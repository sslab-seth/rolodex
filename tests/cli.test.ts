import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { main } from "../src/cli/main";
import { generateExport, toZip } from "../src/sample/generate";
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
      roles: 0,
      targets: 1,
      added: 0,
      deleted: 0,
      outreach: 0,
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

  test("search-role sets, shows and clears; target role overrides; target list shows Why", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    const run = async (...argv: string[]) => {
      const r = makeIo();
      r.io.env = t.io.env;
      const code = await main(argv, r.io);
      return { code, out: r.out(), err: r.err() };
    };
    expect((await run("search-role")).out).toContain("No role set");
    expect((await run("target", "add", "Acme")).out).toBe("Added Acme.\n");
    const before = (await run("target", "list")).out;
    expect(before).toContain("Why Ada Example: ");
    expect(before).toContain("rolodex search-role");
    expect(before).not.toContain("Ranked for");

    expect((await run("search-role", "Product", "Manager")).out).toBe(
      "Set the role you're after: Product Manager\n",
    );
    expect(JSON.parse((await run("search-role", "--json")).out)).toEqual({
      role: "Product Manager",
    });
    const ranked = (await run("target", "list")).out;
    expect(ranked).toContain("  Ranked for: Product Manager (your search)\n");
    // Ada: estimated 4, another role. Ben: estimated 2, plus 1 for the same role. Ada stays first.
    expect(ranked).toContain("  Why Ada Example: estimated 4 of 5; in touch in the last year\n");
    const list = JSON.parse((await run("target", "list", "--json")).out);
    expect(list[0].rankedFor).toEqual({ title: "Product Manager", source: "search" });
    expect(list[0].paths.map((p: { closeness: string }) => p.closeness)).toEqual([
      "different",
      "same",
    ]);
    expect(list[0].paths[1].reasons).toEqual([
      { kind: "strength", value: 2, yours: false },
      { kind: "role", closeness: "same" },
      { kind: "lead" },
      { kind: "contact", last: "2025-01-15T12:00:00Z" },
    ]);

    expect((await run("target", "role", "acme", "--role", "Staff Engineer")).out).toBe(
      "Acme: ranked for Staff Engineer.\n",
    );
    expect((await run("target", "list")).out).toContain(
      "Ranked for: Staff Engineer (this company)",
    );
    expect((await run("target", "role", "acme")).out).toBe("Acme: ranked for Staff Engineer.\n");
    expect((await run("target", "role", "acme", "--clear")).out).toBe(
      "Acme: ranked for Product Manager (your search).\n",
    );
    expect((await run("target", "add", "Globex", "--role", "Recruiter")).out).toBe(
      "Added Globex. Ranked for Recruiter.\n",
    );
    expect((await run("search-role", "--clear")).out).toContain("Cleared the role");
    expect(JSON.parse((await run("search-role", "--json")).out)).toEqual({ role: null });

    for (const [cmd, code] of [
      [["search-role", "&&"], 2],
      [["search-role", "x", "--clear"], 2],
      [["target", "role", "Hooli", "--role", "PM"], 1],
      [["target", "role", "acme", "--role", "PM", "--clear"], 2],
      [["target", "list", "--role", "PM"], 2],
      [["target", "remove", "acme", "--clear"], 2],
    ] as [string[], number][]) {
      const r = await run(...cmd);
      expect({ cmd, code: r.code }).toEqual({ cmd, code });
      expect(r.err).toStartWith("rolodex: ");
    }
  });

  test("apply, application and applications; mistakes exit 1 or 2 and change nothing", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    const run = async (...argv: string[]) => {
      const r = makeIo();
      r.io.env = t.io.env;
      const code = await main(argv, r.io);
      return { code, out: r.out(), err: r.err() };
    };
    expect((await run("applications")).out).toContain("No applications yet.");
    const a = await run(
      "apply",
      "Acme",
      "--title",
      "Data Engineer",
      "--on",
      "2026-12-10",
      "--referrer",
      "Ben Sample",
      "--contact",
      "Ada Example",
    );
    expect(a.code).toBe(0);
    expect(a.out).toContain("#1 Data Engineer at Acme: applied since 2026-12-10\n");
    expect(a.out).toContain("applied:  2026-12-10 (referral)");
    expect(a.out).toMatch(/referrer\s+Ben Sample/);

    const moved = await run("application", "#1", "--stage", "interview", "--on", "2026-12-18");
    expect(moved.out).toContain("interview since 2026-12-18");
    await run("application", "1", "--stage", "rejected", "--on", "2026-12-20");
    await run("apply", "Globex", "--on", "2026-12-12");

    const list = await run("applications");
    expect(list.out).toContain("#1: Ben Sample (referrer), Ada Example (contact)");
    expect(list.out).toContain("1 open of 2.");
    const report = JSON.parse((await run("applications", "--report", "--json")).out);
    expect(report.report).toEqual([
      { channel: "referral", applications: 1, screening: 1, interview: 1, offer: 0 },
      { channel: "direct", applications: 1, screening: 0, interview: 0, offer: 0 },
    ]);
    expect((await run("applications", "--report")).out).toContain("1 of 1");

    const linked = await run("application", "2", "--link", "Ada Example", "--as", "recruiter");
    expect(linked.out).toMatch(/recruiter\s+Ada Example/);
    expect((await run("application", "2", "--unlink", "Ada Example")).out).toContain("none linked");

    // Mistakes: usage errors exit 2, unknown things exit 1; nothing changes.
    for (const argv of [
      ["apply"],
      ["application", "x"],
      ["application", "1", "--on", "2026-12-01"],
      ["application", "1", "--link", "Ada Example"],
      ["application", "1", "--yes"],
      ["application", "1", "--remove", "--stage", "offer"],
      ["applications", "extra"],
      ["application", "1", "--stage", "hired"],
    ]) {
      expect((await run(...argv)).code, argv.join(" ")).toBe(2);
    }
    for (const argv of [
      ["application", "9", "--stage", "offer"],
      ["apply", "Initech", "--referrer", "No Such Person"],
    ]) {
      expect((await run(...argv)).code, argv.join(" ")).toBe(1);
    }
    expect(JSON.parse((await run("applications", "--json")).out).total).toBe(2);

    const ask = await run("application", "1", "--remove");
    expect(ask.out).toContain("Nothing was changed. Add --yes to remove it.");
    expect((await run("application", "1", "--remove", "--yes")).out).toBe(
      "Removed application #1.\n",
    );
    expect(JSON.parse((await run("applications", "--json")).out).total).toBe(1);
  });

  test("reconnect lists reasons under the table; skip and unskip; mistakes fail", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    const run = async (...argv: string[]) => {
      const r = makeIo();
      r.io.env = t.io.env;
      const code = await main(argv, r.io);
      return { code, out: r.out(), err: r.err() };
    };
    await run("target", "add", "Globex");
    const text = (await run("reconnect")).out;
    expect(text).toContain("Last contact");
    expect(text).toContain("Why:\n");
    expect(text).toContain("  Chloé Exemplo: works at Globex Corporation, one of your targets");
    expect(text).toContain("  Eve Demo: works at Globex, one of your targets");
    const json = JSON.parse((await run("reconnect", "--json")).out);
    expect(json).toMatchObject({ skipped: 0, more: 0 });
    expect(json.today).toMatch(/^\d{4}-\d\d-\d\d$/);
    const names = (j: { people: { name: string }[] }) => j.people.map((p) => p.name);
    expect(names(json)).toContain("Eve Demo");
    expect(json.people[0]).not.toHaveProperty("email");

    const skip = await run("reconnect", "skip", "Eve Demo");
    expect(skip.code).toBe(0);
    expect(skip.out).toMatch(
      /^Skipped Eve Demo for this week\. They can show again on \d{4}-\d\d-\d\d\.\n$/,
    );
    const after = JSON.parse((await run("reconnect", "--json")).out);
    expect(names(after)).not.toContain("Eve Demo");
    expect(after.skipped).toBe(1);
    expect((await run("reconnect")).out).toContain("1 skipped this week.\n");
    const skipJson = JSON.parse((await run("reconnect", "skip", "Eve Demo", "--json")).out);
    expect(Object.keys(skipJson).sort()).toEqual(["id", "name", "skippedOn", "untilDay"]);

    expect((await run("reconnect", "unskip", "Eve Demo")).out).toBe(
      "Eve Demo can show on the reconnect list again.\n",
    );
    expect((await run("reconnect", "unskip", "Eve Demo")).out).toBe("Eve Demo wasn't skipped.\n");
    expect(names(JSON.parse((await run("reconnect", "--json")).out))).toContain("Eve Demo");

    const unknown = await run("reconnect", "skip", "Nobody Atall");
    expect(unknown.code).not.toBe(0);
    expect(unknown.err).toContain("no one matches");
    expect((await run("reconnect", "skip")).code).toBe(2);
    expect((await run("reconnect", "Eve")).code).toBe(2);
    expect((await run("reconnect", "--limit", "0")).code).toBe(2);
    expect((await run("reconnect", "--due")).code).toBe(2);
  });

  test("reach, outreach --due, pitch and draft; target list shows the stage; mistakes exit 2", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    const run = async (...argv: string[]) => {
      const r = makeIo();
      r.io.env = t.io.env;
      const code = await main(argv, r.io);
      return { code, out: r.out(), err: r.err() };
    };
    expect((await run("outreach")).out).toContain("No outreach yet.");
    expect((await run("reach", "Ada Example")).out).toContain("No outreach recorded");
    // Monday Jan 5, 2026: follow up Monday Jan 12, long past, so due.
    const ada = await run("reach", "Ada Example", "--stage", "contacted", "--on", "2026-01-05");
    expect(ada.code).toBe(0);
    expect(ada.out).toContain("Ada Example: contacted since 2026-01-05\n");
    expect(ada.out).toContain("  company:   Acme, Inc.\n");
    expect(ada.out).toContain("  follow up: 2026-01-12 (due)\n");
    expect(ada.out).toContain("    2026-01-05  contacted\n");
    const ben = await run(
      "reach",
      "Ben Sample",
      "--stage",
      "replied",
      "--on",
      "2026-01-06",
      "--follow-up",
      "2099-01-02",
      "--json",
    );
    expect(JSON.parse(ben.out).outreach).toMatchObject({
      stage: "replied",
      followUpOn: "2099-01-02",
    });

    const list = (await run("outreach")).out;
    expect(list).toContain("Follow up");
    expect(list).toContain("2026-01-12 (due)");
    expect(list).toContain("1 follow-up due today.\n");
    expect(list.indexOf("Ada Example")).toBeLessThan(list.indexOf("Ben Sample"));
    const due = JSON.parse((await run("outreach", "--due", "--json")).out);
    expect(due.people.map((p: { name: string }) => p.name)).toEqual(["Ada Example"]);
    expect(due).toMatchObject({ total: 2, due: 1 });

    expect((await run("reach", "Ada Example", "--no-follow-up")).out).toContain("  follow up: -\n");
    expect(JSON.parse((await run("outreach", "--json")).out).due).toBe(0);

    expect((await run("target", "add", "Acme")).code).toBe(0);
    await run("reach", "Ada Example", "--follow-up", "2026-01-20");
    expect((await run("target", "list")).out).toContain(
      "  Why Ada Example (contacted, follow-up due since Jan 20): ",
    );

    expect((await run("pitch")).out).toContain("No pitch yet.");
    const draft = (await run("draft", "Ada Example")).out;
    expect(draft).toStartWith("Hi Ada,\n\nI'm looking for a [the role you're after] role");
    expect(draft).toContain('Add your pitch: rolodex pitch "..."');
    expect((await run("pitch", "I", "lead", "platform", "teams.")).out).toBe(
      "Saved your pitch: I lead platform teams.\n",
    );
    await run("search-role", "Product Manager");
    const d = JSON.parse((await run("draft", "Ada Example", "--json")).out);
    expect(d.missing).toEqual([]);
    expect(d.blurb).toBe(
      "I lead platform teams. I'm interested in Product Manager roles at Acme, Inc.",
    );
    expect((await run("pitch", "--clear")).out).toBe("Cleared your pitch.\n");

    const backup = join(tmpDir(), "b.json");
    expect((await run("backup", backup)).out).toContain("outreach with 2 people");
    expect((await run("reach", "Ben Sample", "--clear")).out).toBe(
      "Stopped tracking outreach with Ben Sample.\n",
    );
    const restored = (await run("restore", backup)).out;
    expect(restored).toContain("  outreach:      1 (1 kept as they were, already as new)\n");
    expect(restored).toContain("  pitch:         kept as it was\n");

    for (const [cmd, code] of [
      [["reach", "Ada Example", "--stage", "SECRET"], 2],
      [["reach", "Ada Example", "--stage", "replied", "--on", "2026-02-30"], 2],
      [["reach", "Ada Example", "--follow-up", "2026-02-01", "--no-follow-up"], 2],
      [["reach", "Ada Example", "--clear", "--stage", "closed"], 2],
      [["reach", "Ada Example", "--on", "2026-01-01"], 2],
      [["reach", "Gail Mock", "--follow-up", "2026-02-01"], 1],
      [["reach"], 2],
      [["pitch", "x", "--clear"], 2],
      [["pitch", "x".repeat(501)], 2],
      [["draft"], 2],
      [["outreach", "--due", "x"], 2],
      [["outreach", "--stage", "x"], 2],
    ] as [string[], number][]) {
      const r = await run(...cmd);
      expect({ cmd, code: r.code }).toEqual({ cmd, code });
      expect(r.err).toStartWith("rolodex: ");
      expect(r.err).not.toContain("SECRET");
    }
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

  test("role sets, shows (you), and clears", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    const mine = async (...argv: string[]) => {
      const r = makeIo();
      r.io.env = t.io.env;
      const code = await main(argv, r.io);
      return { code, out: r.out(), err: r.err() };
    };
    const plain = (await mine("show", "Ada")).out;
    expect(await mine("role", "Ada", "Example", "--company", "Hooli", "--title", "CTO")).toEqual({
      code: 0,
      out: "Set Ada Example to CTO at Hooli.\n",
      err: "",
    });
    const shown = (await mine("show", "Ada")).out;
    expect(shown).toContain("  current:      CTO at Hooli (you)\n");
    expect(shown).toMatch(/\d{4}-\d\d-\d\d \(you\) +Hooli +CTO/);
    expect(shown).toMatch(/2026-12-15 +Acme, Inc\. +Staff Engineer/);
    const hooli = JSON.parse((await mine("who-at", "Hooli", "--json")).out);
    expect(hooli.map((p: { name: string }) => p.name)).toContain("Ada Example");

    expect((await mine("role", "Ada", "--company", "")).out).toBe("Set Ada Example to CTO.\n");
    expect(JSON.parse((await mine("role", "Ada", "--title", "Founder", "--json")).out)).toEqual({
      id: expect.any(Number),
      name: "Ada Example",
      company: null,
      title: "Founder",
    });
    expect((await mine("role", "Ada", "--clear")).out).toBe("Cleared the role for Ada Example.\n");
    expect((await mine("show", "Ada")).out).toBe(plain);
  });

  test("add, edit, delete --yes, undelete and export-person", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    const mine = async (...argv: string[]) => {
      const r = makeIo();
      r.io.env = t.io.env;
      const code = await main(argv, r.io);
      return { code, out: r.out(), err: r.err() };
    };
    const added = await mine(
      "add",
      "Zoë",
      "van",
      "Ñandú",
      "--company",
      "Hooli",
      "--title",
      "Recruiter",
      "--url",
      "https://www.linkedin.com/in/test-zoe",
      "--how",
      "Met at a meetup",
    );
    expect(added.code).toBe(0);
    expect(added.out).toMatch(/^Added Zoë van Ñandú \(#\d+\)\.\n$/);
    const id = Number(/#(\d+)/.exec(added.out)?.[1]);
    const shown = (await mine("show", "ñandú")).out;
    expect(shown).toContain("how known:    Met at a meetup");
    expect(shown).toContain("(by you)");
    expect(shown).toContain("Recruiter at Hooli");

    // The same link again is refused, naming who is already there.
    const again = await mine("add", "Someone", "--url", "linkedin.com/in/test-ada");
    expect(again.code).toBe(1);
    expect(again.err).toContain("Ada Example is already in your rolodex");
    expect(again.err).toContain(`#${await idOf(mine, "Ada")}`);
    expect((await mine("add", "X", "--url", "example.com")).code).toBe(2);
    expect((await mine("add")).code).toBe(2);
    const split = JSON.parse(
      (await mine("add", "--first", "Mary Ann", "--last", "van Dijk", "--json")).out,
    );
    expect(split.name).toBe("Mary Ann van Dijk");
    const raw = new Database(t.dbPath, { readonly: true });
    expect(
      raw.query("SELECT first_name AS f, last_name AS l FROM contacts WHERE id = ?").get(split.id),
    ).toEqual({ f: "Mary Ann", l: "van Dijk" });
    raw.close();
    expect((await mine("add", "Zoë", "--last", "x")).code).toBe(2); // words and flags, not both
    expect(JSON.parse((await mine("add", "Solo", "--json")).out)).toMatchObject({
      added: true,
      name: "Solo",
    });

    expect((await mine("edit", `#${id}`, "--first", "Zoe")).out).toBe("Saved Zoe Ñandú.\n");
    expect((await mine("edit", "Ada", "--how", "work")).code).toBe(2);
    expect((await mine("edit", "Ada")).code).toBe(2);
    expect((await mine("edit", "Ada", "--last", "Exampel")).out).toBe("Saved Ada Exampel.\n");

    const file = join(tmpDir(), "zoe.json");
    expect((await mine("export-person", "Zoe", file)).out).toContain(`to ${file}`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect((await mine("export-person", "Zoe", file)).code).toBe(2); // never overwrites
    const record = JSON.parse((await mine("export-person", "Ada")).out);
    expect(record).toMatchObject({
      format: "rolodex-person",
      contact: { email: "ada@example.com" },
    });

    const del = await mine("delete", "Ben", "--yes");
    expect(del.out).toBe("Deleted Ben Sample. Rolodex will skip them in future imports.\n");
    const later = writeFolder(
      join(tmpDir(), "Complete_12-16-2026"),
      withEdit(fixtureFiles(), "Connections.csv", "Gail,Mock", "Gail,Mockingbird"),
    );
    const reimport = await mine("import", later);
    expect(reimport.out).toContain("about people you deleted");
    expect((await mine("show", "Ben")).out).toBe("No match.\n");
    // Adding them back by hand says the deletion still applies to their LinkedIn record.
    const back = await mine("add", "Ben", "Again", "--url", "linkedin.com/in/test-ben");
    expect(back.out).toContain("imports still skip their LinkedIn record");
    expect(back.out).toContain("rolodex undelete linkedin.com/in/test-ben");
    expect(
      JSON.parse(
        (await mine("add", "Ben", "Third", "--url", "linkedin.com/in/test-ben2", "--json")).out,
      ),
    ).not.toHaveProperty("linkDeleted");
    expect((await mine("undelete", "https://www.linkedin.com/in/test-ben")).out).toContain("Done.");
    expect((await mine("undelete", "https://www.linkedin.com/in/test-ben")).out).toContain(
      "Nothing was changed",
    );
    expect((await mine("stats")).out).toContain("added by you:         5");
  });

  test("delete without --yes changes nothing", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    const r = makeIo();
    r.io.env = t.io.env;
    expect(await main(["delete", "Ada"], r.io)).toBe(0);
    expect(r.out()).toContain("This deletes Ada Example");
    expect(r.out()).toContain("  interactions: 3");
    expect(r.out()).toContain("Nothing was changed. Add --yes to delete.");
    const j = makeIo();
    j.io.env = t.io.env;
    await main(["delete", "Ada", "--json"], j.io);
    expect(JSON.parse(j.out())).toMatchObject({ deleted: false, name: "Ada Example" });
    expect(JSON.parse(j.out())).not.toHaveProperty("email");
    const s = makeIo();
    s.io.env = t.io.env;
    await main(["show", "Ada"], s.io);
    expect(s.out()).toContain("Ada Example");
  });

  test("merge lists, previews, merges with --yes and dismisses with --not-same", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    const mine = async (...argv: string[]) => {
      const r = makeIo();
      r.io.env = t.io.env;
      const code = await main(argv, r.io);
      return { code, out: r.out(), err: r.err() };
    };
    const ada = await idOf(mine, "Ada");
    const ben = await idOf(mine, "Ben");
    expect((await mine("merge")).out).toBe("No one looks like a duplicate.\n");
    const a2 = Number(/#(\d+)/.exec((await mine("add", "Ada", "Example")).out)?.[1]);
    const b2 = Number(/#(\d+)/.exec((await mine("add", "ben", "sample")).out)?.[1]);
    const list = (await mine("merge")).out;
    expect(list).toContain(`#${a2} Ada Example`);
    expect(list).toContain(`#${ada} Ada Example`);
    expect(list).toContain("same name");
    expect(JSON.parse((await mine("merge", "--json")).out)).toHaveLength(2);

    const preview = await mine("merge", String(a2), String(ada));
    expect(preview.out).toContain(`keeps Ada Example (#${ada}) and removes Ada Example (#${a2})`);
    expect(preview.out).toContain("Nothing was changed. Add --yes to merge");
    expect(JSON.parse((await mine("merge", "--json")).out)).toHaveLength(2);

    expect((await mine("merge", `#${a2}`, `#${ada}`, "--yes")).out).toBe(
      `Merged into Ada Example (#${ada}).\n`,
    );
    expect((await mine("merge", String(b2), String(ben), "--not-same")).out).toContain(
      "won't suggest them again",
    );
    expect((await mine("merge")).out).toBe("No one looks like a duplicate.\n");
    for (const bad of [
      ["merge", String(ada)],
      ["merge", "x", "y"],
      ["merge", "--yes"],
      ["merge", "1", "2", "--yes", "--not-same"],
      ["merge", String(ada), String(ada), "--yes"],
    ]) {
      expect((await mine(...bad)).code, bad.join(" ")).toBe(2);
    }
    expect((await mine("merge", String(ada), String(ben), "--yes")).code).toBe(2); // two exports
  });

  test("fill lists people without a company, text and json", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    const text = makeIo();
    text.io.env = t.io.env;
    expect(await main(["fill"], text.io)).toBe(0);
    expect(text.out()).toMatch(/Gail Mock +1 \(estimate\) +linkedin\.com\/in\/test-gail\n/);
    expect(text.out()).toContain("0 filled in; 1 connection(s) still have no company.\n");
    const json = makeIo();
    json.io.env = t.io.env;
    expect(await main(["fill", "--limit", "5", "--json"], json.io)).toBe(0);
    const res = JSON.parse(json.out());
    expect(res).toMatchObject({ total: 1, filled: 0, people: [{ name: "Gail Mock" }] });
    expect(json.out()).not.toContain("@");

    const again = makeIo();
    again.io.env = t.io.env;
    await main(["role", "Gail", "--company", "Vandelay"], again.io);
    await main(["fill"], again.io);
    expect(again.out()).toContain("No one to fill in.\n1 filled in; 0 connection(s)");
  });

  test("a thin export prints the guidance once, json stays clean", async () => {
    const zip = join(tmpDir(), "Complete_LinkedInDataExport_12-21-2026.zip");
    writeFileSync(
      zip,
      toZip(generateExport({ seed: 203, connections: 40, messages: 120, thin: true })),
    );
    const GUIDE = "None of your LinkedIn exports list companies";
    const t = makeIo();
    expect(await main(["import", zip], t.io)).toBe(0);
    expect(t.out().split(GUIDE)).toHaveLength(2);
    expect(t.out()).toContain("rolodex fill");

    const j = makeIo();
    expect(await main(["import", zip, "--json"], j.io)).toBe(0);
    expect(j.out()).not.toContain(GUIDE);
    expect(() => JSON.parse(j.out())).not.toThrow();

    const run = async (...argv: string[]) => {
      const r = makeIo();
      r.io.env = t.io.env;
      expect(await main(argv, r.io)).toBe(0);
      return r.out();
    };
    expect(await run("who-at", "Acme")).toContain(GUIDE);
    expect(await run("where")).toContain(GUIDE);
    await run("target", "add", "Acme");
    expect(await run("target", "list")).toContain(GUIDE);
    expect(await run("lost-touch")).not.toContain(GUIDE);
    expect(JSON.parse(await run("who-at", "Acme", "--json"))).toEqual([]);

    const first = JSON.parse(await run("fill", "--limit", "1", "--json")).people[0];
    await run("role", first.profileUrl, "--company", "Acme");
    const found = await run("who-at", "Acme");
    expect(found).toContain(first.name);
    expect(found).not.toContain(GUIDE);
    expect(await run("target", "list")).not.toContain(GUIDE);
  });

  test("role mistakes", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    for (const cmd of [
      ["role", "Ada"],
      ["role", "--company", "Acme"],
      ["role", "Ada", "--company", "Acme", "--clear"],
      ["role", "Ada", "--title", `SECRET${"x".repeat(201)}`],
      ["role", "Ada", "--company", ",,,"],
      ["role", "Ada", "--text", "x"],
      ["fill", "x"],
      ["fill", "--limit", "0"],
      ["show", "Ada", "--company", "Acme"],
    ]) {
      expect(await main(cmd, t.io), cmd.join(" ").slice(0, 40)).toBe(2);
    }
    expect(await main(["role", "ex", "--company", "Acme"], t.io)).toBe(1); // two people match
    expect(await main(["role", "nobody", "--company", "Acme"], t.io)).toBe(1);
    expect(t.err()).toContain("2 people match");
    expect(t.err()).not.toContain("SECRET");
  });

  test("import of LinkedIn's first installment explains what to do", async () => {
    const t = makeIo();
    const path = join(tmpDir(), "Basic_LinkedInDataExport_12-22-2026.zip");
    writeFileSync(
      path,
      toZip(
        new Map([
          ["Profile.csv", "x"],
          ["Positions.csv", "x"],
        ]),
      ),
    );
    expect(await main(["import", path], t.io)).toBe(1);
    expect(t.err()).toContain("first part of your LinkedIn export");
    expect(t.err()).toContain("Nothing was changed");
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
      [[], 12],
      [["--allow-changes"], 24],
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

  test("data shows path, size, counts and last backup; --open uses the opener; failure prints the folder; backup records the last backup", async () => {
    const t = makeIo();
    const opened: string[] = [];
    let opens = true;
    const run = async (...argv: string[]) => {
      const r = makeIo();
      r.io.env = t.io.env;
      const io = {
        ...r.io,
        openFolder: async (dir: string) => {
          opened.push(dir);
          return opens;
        },
      };
      const code = await main(argv, io);
      return { code, out: r.out(), err: r.err() };
    };
    expect((await run(...IMPORT)).code).toBe(0);
    const first = await run("data");
    expect(first.code).toBe(0);
    expect(first.out).toContain(`  file:        ${t.dbPath} (`);
    expect(first.out).toMatch(/people: +10 \(\d+ connections, 0 you added\)/);
    expect(first.out).toContain("  imports:     1 (latest export 2026-12-15)");
    expect(first.out).toContain("  last backup: never");
    expect(first.out).toContain("rolodex backup <file.json>");
    expect(first.out).toContain("rolodex web app keeps its own data");
    expect(opened).toEqual([]);

    expect((await run("strength", "Ada", "Example", "4")).code).toBe(0);
    expect((await run("backup", join(tmpDir(), "n.json"))).code).toBe(0);
    const json = JSON.parse((await run("data", "--json", "--open")).out);
    expect(json).toMatchObject({ path: t.dbPath, contacts: 10, strengths: 1, opened: true });
    expect(json).not.toHaveProperty("webApp");
    expect(json.bytesOnDisk).toBeGreaterThan(0);
    expect(json.lastBackupAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(opened).toEqual([dirname(t.dbPath)]);

    expect((await run("data", "--open")).out).toContain(`Opened ${dirname(t.dbPath)}.`);
    opens = false;
    const failed = await run("data", "--open");
    expect(failed.code).toBe(0);
    expect(failed.out).toContain(`Couldn't open the folder. It is ${dirname(t.dbPath)}.`);
    expect(failed.out).not.toContain("last backup: never");

    const extra = await run("data", "extra");
    expect(extra.code).toBe(2);
    expect(extra.err).toContain("data takes no arguments");
  });
});

/** A person's id, through the CLI. */
async function idOf(
  run: (...argv: string[]) => Promise<{ out: string }>,
  name: string,
): Promise<number> {
  return JSON.parse((await run("show", name, "--json")).out).id;
}

describe("cli everyone (F-235)", () => {
  test("text, JSON, paging, filter and the CSV file", async () => {
    const t = makeIo();
    await main(IMPORT, t.io);
    const run = async (...argv: string[]) => {
      const r = makeIo();
      r.io.env = t.io.env;
      const code = await main(argv, r.io);
      return { code, out: r.out(), err: r.err() };
    };
    const text = await run("everyone", "--limit", "3");
    expect(text.code).toBe(0);
    expect(text.out).toContain("Name");
    expect(text.out).toContain("Last in touch");
    expect(text.out).toContain("Showing 1 to 3 of 10. Next: --offset 3\n");

    const all = JSON.parse((await run("everyone", "--json")).out);
    expect(all).toMatchObject({ total: 10, offset: 0, limit: 100 });
    const names = all.people.map((p: { name: string }) => p.name);
    expect(names).toEqual([...names].sort((a: string, b: string) => a.localeCompare(b)));
    expect(JSON.stringify(all)).not.toContain("@example.com");
    const page = JSON.parse((await run("everyone", "--json", "--offset", "8", "--limit", "5")).out);
    expect(page.people.map((p: { id: number }) => p.id)).toEqual(
      all.people.slice(8).map((p: { id: number }) => p.id),
    );
    const acme = JSON.parse((await run("everyone", "--json", "--filter", "acme")).out);
    expect(acme.people.map((p: { name: string }) => p.name)).toEqual(["Ada Example", "Ben Sample"]);
    expect((await run("everyone", "--filter", "nobody here")).out).toBe(
      "No one's name or company has that in it.\n",
    );
    expect((await run("everyone", "--offset", "50")).out).toContain("past the end");

    expect((await run("everyone", "--limit", "201")).code).toBe(2);
    expect((await run("everyone", "--offset", "-1")).code).toBe(2);
    expect((await run("everyone", "Ada")).code).toBe(2);
    expect((await run("everyone", "--yes")).code).toBe(2);
    expect((await run("everyone", "--csv", "--filter", "acme")).code).toBe(2);
    expect((await run("everyone", "--csv", "out.txt")).code).toBe(2);

    const stdout = await run("everyone", "--csv");
    expect(stdout.out.startsWith("\uFEFFFirst name,Last name,Company,Title,Connection,")).toBe(
      true,
    );
    expect(stdout.out).toContain("ada@example.com");
    expect(stdout.out.split("\r\n")).toHaveLength(12);

    const file = join(tmpDir(), "everyone.csv");
    const saved = await run("everyone", "--csv", file);
    expect(saved.out).toBe(
      `Saved 10 people to ${file}.\nIt includes email addresses where rolodex has them. Anyone who has this file can read it.\n`,
    );
    expect(readFileSync(file, "utf8")).toBe(stdout.out);
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    expect((await run("everyone", "--csv", file)).code).toBe(2); // never overwrites
    expect(JSON.parse((await run("everyone", "--csv", file, "--yes", "--json")).out)).toEqual({
      file,
      count: 10,
    });
  });
});
