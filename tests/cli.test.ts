import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { main } from "../src/cli/main";
import { writeFolder } from "./fixtures/generate";
import { cleanup, FIXTURE_DIR, fixtureFiles, tmpDir, withEdit } from "./helpers";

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
});
