import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { main } from "../src/cli/main";
import { writeFolder } from "./fixtures/generate";
import { cleanup, FIXTURE_DIR, fixtureFiles, tmpDir, withEdit } from "./helpers";
import { startMcp } from "./mcp-process";

afterEach(cleanup);

function makeIo() {
  const out: string[] = [];
  const err: string[] = [];
  const dbPath = join(tmpDir(), "cli", "rolodex.db");
  return {
    io: {
      stdout: (s: string) => void out.push(s),
      stderr: (s: string) => void err.push(s),
      env: { ROLODEX_DB: dbPath } as Record<string, string | undefined>,
    },
    out: () => out.join(""),
    err: () => err.join(""),
    dbPath,
  };
}

const IMPORT = ["import", FIXTURE_DIR, "--export-date", "2026-12-15"];

describe("cli", () => {
  test("help exits 0", async () => {
    const t = makeIo();
    expect(await main(["--help"], t.io)).toBe(0);
    expect(t.out()).toContain("Usage:");
    expect(await main([], t.io)).toBe(0);
  });

  test("version prints package version", async () => {
    const t = makeIo();
    expect(await main(["--version"], t.io)).toBe(0);
    expect(t.out()).toBe(`${pkg.version}\n`);
  });

  test("unknown flag exits 2", async () => {
    const t = makeIo();
    expect(await main(["stats", "--bogus"], t.io)).toBe(2);
    expect(t.err()).toStartWith("rolodex: ");
    expect(await main(["frobnicate"], t.io)).toBe(2);
    expect(await main(["where", "--days", "3"], t.io)).toBe(2);
    expect(await main(["lost-touch", "--days", "abc"], t.io)).toBe(2);
  });

  test("import then who-at --json", async () => {
    const t = makeIo();
    expect(await main(IMPORT, t.io)).toBe(0);
    expect(t.out()).toContain("interactions: 10");
    const j = makeIo();
    j.io.env = t.io.env;
    expect(await main(["who-at", "Globex", "--json"], j.io)).toBe(0);
    const rows = JSON.parse(j.out()) as { name: string; status: string }[];
    expect(rows.map((r) => r.name).sort()).toEqual(["Chloé Exemplo", "Eve Demo"]);
  });

  test("every query command works in text and json", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    const cmds = [
      ["who-at", "acme", "--current-only"],
      ["lost-touch", "--days", "30", "--limit", "3"],
      ["where", "--limit", "5"],
      ["show", "Ada"],
      ["show", "ex"],
      ["show", "no-such-person"],
      ["stats"],
    ];
    for (const cmd of cmds) {
      for (const json of [false, true]) {
        const r = makeIo();
        r.io.env = t.io.env;
        const code = await main(json ? [...cmd, "--json"] : cmd, r.io);
        expect(code).toBe(0);
        expect(r.err()).toBe("");
        if (json) expect(() => JSON.parse(r.out())).not.toThrow();
        else expect(r.out().length).toBeGreaterThan(0);
      }
    }
  });

  test("notes, strengths, targets, backup and restore", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    const run = async (env: Record<string, string | undefined>, ...argv: string[]) => {
      const r = makeIo();
      r.io.env = env;
      const code = await main(argv, r.io);
      return { code, out: r.out(), err: r.err() };
    };
    const mine = (...argv: string[]) => run(t.io.env, ...argv);

    const plain = (await mine("show", "Ada")).out;
    expect(plain).not.toContain("strength");
    expect((await mine("strength", "Ada", "Example", "5")).out).toBe(
      "Set Ada Example to 5 of 5.\n",
    );
    expect((await mine("note", "Ada", "--text", "Likes tea\nand maps")).code).toBe(0);
    const shown = (await mine("show", "Ada")).out;
    expect(shown).toContain(
      "  strength:     5 of 5\n  note:         Likes tea\n                and maps\n",
    );
    expect(JSON.parse((await mine("show", "Ada", "--json")).out)).toMatchObject({ strength: 5 });

    expect((await mine("target", "list")).out).toContain("No targets yet");
    expect((await mine("target", "add", "Acme")).out).toBe("Added Acme.\n");
    expect((await mine("target", "add", "Acme,", "Inc.")).out).toBe("Acme is already a target.\n");
    expect((await mine("target", "list")).out).toMatch(
      /Acme +Ada Example +Acme, Inc\. +current +5 +2/,
    );
    const list = JSON.parse((await mine("target", "list", "--json")).out);
    expect(list[0].paths.map((p: { name: string }) => p.name)).toEqual([
      "Ada Example",
      "Ben Sample",
    ]);

    const file = join(tmpDir(), "notes.json");
    expect(JSON.parse((await mine("backup", file, "--json")).out)).toEqual({
      file,
      people: 1,
      targets: 1,
    });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect((await mine("backup", file)).code).toBe(2); // never overwrites

    const other = makeIo().io.env;
    const early = await run(other, "restore", file);
    expect(early.out).toContain("targets added: 1");
    expect(early.out).toContain("linkedin.com/in/test-ada");
    await run(other, ...IMPORT);
    expect(JSON.parse((await run(other, "restore", file, "--json")).out)).toMatchObject({
      restored: 1,
      notFound: [],
    });
    expect((await run(other, "show", "Ada")).out).toBe(shown);

    expect((await mine("target", "remove", "acme inc")).out).toBe("Removed Acme.\n");
    expect((await mine("target", "remove", "acme")).code).toBe(1);
    expect((await mine("note", "Ada", "--clear")).code).toBe(0);
    expect((await mine("strength", "Ada", "clear")).code).toBe(0);
    expect((await mine("show", "Ada")).out).toBe(plain);
  });

  test("note and target mistakes", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    for (const cmd of [
      ["note", "Ada"],
      ["note", "Ada", "--text", "x", "--clear"],
      ["note", "Ada", "--text", "x".repeat(5001)],
      ["strength", "Ada", "6"],
      ["strength", "5"],
      ["target"],
      ["target", "add"],
      ["target", "add", ",,"],
      ["target", "list", "x"],
      ["backup"],
      ["restore", "no-such-file.json"],
      ["stats", "--clear"],
    ]) {
      expect(await main(cmd, t.io), cmd.join(" ").slice(0, 40)).toBe(2);
    }
    expect(await main(["strength", "ex", "3"], t.io)).toBe(1); // two people match
    expect(await main(["strength", "nobody", "3"], t.io)).toBe(1);

    const bad = join(tmpDir(), "bad.json");
    writeFileSync(bad, '{"format":"rolodex-notes","version":1,"note":"SENTINEL');
    const fresh = makeIo();
    expect(await main(["restore", bad], fresh.io)).toBe(1);
    expect(fresh.err()).not.toContain("SENTINEL");
    expect(existsSync(bad)).toBe(true);
  });

  test("import twice says already imported", async () => {
    const t = makeIo();
    expect(await main(IMPORT, t.io)).toBe(0);
    const again = makeIo();
    again.io.env = t.io.env;
    expect(await main(IMPORT, again.io)).toBe(0);
    expect(again.out()).toContain("already imported");
  });

  test("--db overrides the environment", async () => {
    const t = makeIo();
    const other = join(tmpDir(), "other.db");
    expect(await main([...IMPORT, "--db", other], t.io)).toBe(0);
    const s = makeIo();
    expect(await main(["stats", "--json", "--db", other], s.io)).toBe(0);
    expect(JSON.parse(s.out()).contacts).toBe(10);
  });

  test("missing export date exits 2", async () => {
    const t = makeIo();
    expect(await main(["import", FIXTURE_DIR], t.io)).toBe(2);
    expect(t.err()).toContain("--export-date");
  });

  test("error output contains no cell values", async () => {
    // A required header is missing in a file full of private-looking content.
    const bad = withEdit(fixtureFiles(), "messages.csv", '"DATE",', '"WHEN",');
    const dir = writeFolder(join(tmpDir(), "Complete_12-15-2026"), bad);
    const t = makeIo();
    expect(await main(["import", dir], t.io)).toBe(1);
    // An unterminated quote right after private content.
    const broken = new Map(fixtureFiles());
    broken.set(
      "Invitations.csv",
      'From,To,Sent At,Message,Direction,inviterProfileUrl,inviteeProfileUrl\nAda Example,x,"ROLODEX-SENTINEL-INVITE never closed\n',
    );
    const dir2 = writeFolder(join(tmpDir(), "Complete_12-16-2026"), broken);
    expect(await main(["import", dir2], t.io)).toBe(1);
    const err = t.err();
    expect(err).toContain("messages.csv");
    expect(err).toContain("Invitations.csv: line 2");
    for (const secret of ["ROLODEX-SENTINEL", "Ada", "Example", "test-ada", "multi-line"]) {
      expect(err).not.toContain(secret);
    }
    expect(t.out()).toBe("");
  });

  test("unexpected errors are generic unless ROLODEX_DEBUG=1", async () => {
    const t = makeIo();
    // A directory where the database file should be makes sqlite fail with a non-rolodex error.
    t.io.env.ROLODEX_DB = tmpDir();
    expect(await main(["stats"], t.io)).toBe(1);
    expect(t.err()).toContain("unexpected error");
  });

  test("mcp serves until stdin closes, read-only unless asked", async () => {
    const t = makeIo();
    expect(await main(IMPORT, t.io)).toBe(0);
    const cli = ["bun", join(import.meta.dir, "..", "src", "cli", "main.ts"), "mcp"];
    for (const [flags, tools] of [
      [[], 6],
      [["--allow-changes"], 10],
    ] as const) {
      const p = startMcp([...cli, ...flags, "--db", t.dbPath], {});
      await p.initialize();
      expect((await p.request("tools/list")).result?.tools).toHaveLength(tools);
      expect((await p.call("who_at", { company: "Globex" })).total).toBe(2);
      expect((await p.end()).exitCode).toBe(0);
    }
    expect(await main(["mcp", "--json"], t.io)).toBe(2);
    expect(await main(["mcp", "extra"], t.io)).toBe(2);
    expect(await main(["stats", "--allow-changes"], t.io)).toBe(2);
  }, 20_000);
});
