import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openExport } from "../src/core/bun";
import {
  addPerson,
  addTarget,
  companyCandidates,
  findNamesInText,
  getRole,
  importExport,
  listTargets,
  MAX_PASTE_CHARS,
  RolodexError,
  type SqlDatabase,
  setCompanyFor,
  setNote,
  setRole,
  show,
} from "../src/core/index";
import { cleanup, FIXTURE_DATE, FIXTURE_DIR, freshDb } from "./helpers";

afterEach(cleanup);

const NOW = new Date("2026-12-22T12:00:00Z");
const TODAY = "2026-12-22";
const idOf = (db: SqlDatabase, name: string) => (show(db, name) as { id: number }).id;

let db: SqlDatabase;
let ids: Record<string, number>;

beforeEach(async () => {
  db = freshDb().db;
  importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }));
  const add = (first: string, last: string) => addPerson(db, { first, last }, NOW);
  ids = {
    ada: idOf(db, "Ada Example"),
    ben: idOf(db, "Ben Sample"),
    gail: idOf(db, "Gail Mock"),
    hal: idOf(db, "Hal Stub"),
    zoe: add("Zoë", "Ñandú"),
    sean: add("Seán", "O'Brien"),
    mary: add("Mary Ann", "van Dijk"),
    li1: add("Li", "Wei"),
    li2: add("Li", "Wei"),
    solo: add("Solo", ""),
  };
});

describe("fill in a company", () => {
  test("companyCandidates ranks strongest first, includes hand-added people, marks here / byYou", () => {
    setNote(db, ids.gail as number, { strength: 5 }, NOW);
    setRole(db, ids.hal as number, { company: "Globex" }, NOW);
    const { company, candidates } = companyCandidates(db, "  Acme ", NOW);
    expect(company).toBe("Acme");
    expect(candidates[0]?.id).toBe(ids.gail as number);
    // Connections and people added by hand, never a message-only contact.
    expect(candidates.some((c) => c.name === "Ivy Visitor")).toBe(false);
    const by = (id: number | undefined) => candidates.find((c) => c.id === id);
    expect(by(ids.zoe)).toMatchObject({ addedByYou: true, isConnection: false, current: null });
    expect(by(ids.ada)).toMatchObject({
      here: true,
      current: { company: "Acme, Inc.", title: "Staff Engineer", byYou: false },
    });
    expect(by(ids.hal)).toMatchObject({ here: false, current: { company: "Globex", byYou: true } });
    expect(by(ids.gail)).toMatchObject({ here: false, current: null, strength: 5 });
    expect(() => companyCandidates(db, "   ")).toThrow(RolodexError);
  });

  test("findNamesInText finds full names in messy text", () => {
    const text = [
      "Search results",
      "• 1st",
      "View Ada Example’s profile",
      "Ada Example",
      "Staff Engineer at Somewhere",
      "Message",
      "ZOË ÑANDÚ (She/Her) 🚀",
      "Seán O’Brien, PhD · 1st",
      "Mary Ann van Dijk | Designer",
      "Ben\tSample",
      "Hal Stub".normalize("NFD"),
      "Zoë Ñandú".normalize("NFD"),
    ].join("\n");
    const found = findNamesInText(db, text);
    expect(found.ids).toEqual([
      ids.ada as number,
      ids.zoe as number,
      ids.sean as number,
      ids.mary as number,
      ids.ben as number,
      ids.hal as number,
    ]);
    expect(found.shared).toEqual([]);
  });

  test("findNamesInText: a name shared by two people goes to shared; a one-word name never matches; 'AdaExample' doesn't match", () => {
    const found = findNamesInText(db, "Li Wei\nSolo\nAdaExample\nLi Wei again");
    expect(found.ids).toEqual([]);
    expect(found.shared).toEqual([[ids.li1 as number, ids.li2 as number]]);
  });

  test("findNamesInText refuses more than MAX_PASTE_CHARS with PASTE_TOO_LARGE, and the message has no pasted text", () => {
    const text = `Ada Example SECRET-PASTE ${"x".repeat(MAX_PASTE_CHARS)}`;
    let caught: unknown;
    try {
      findNamesInText(db, text);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(RolodexError);
    expect((caught as RolodexError).code).toBe("PASTE_TOO_LARGE");
    expect((caught as Error).message).not.toContain("SECRET");
    expect((caught as Error).message).not.toContain("Ada");
    // Exactly at the cap is fine.
    expect(findNamesInText(db, "y".repeat(MAX_PASTE_CHARS)).ids).toEqual([]);
  });

  test("findNamesInText on script-like text finds nothing and throws nothing", () => {
    const text = `<img src=x onerror=alert(1)>\u0000\uFFFF<script>var AdaExample=1</script>${"{}[];".repeat(2000)}`;
    expect(findNamesInText(db, text)).toEqual({ ids: [], shared: [] });
    expect(findNamesInText(db, "")).toEqual({ ids: [], shared: [] });
  });

  test("setCompanyFor keeps an entered title, skips people already there by your entry, ignores unknown ids, is one transaction, and target ranking then lists them", () => {
    setRole(db, ids.zoe as number, { title: "Designer" }, NOW);
    setRole(db, ids.hal as number, { company: "Initech" }, NOW);
    const later = new Date("2026-12-22T13:00:00Z");
    const ivy = idOf(db, "Ivy Visitor");
    const result = setCompanyFor(
      db,
      "Initech",
      [ids.zoe as number, ids.zoe as number, ids.hal as number, ids.gail as number, 99_999, ivy],
      later,
    );
    expect(result).toEqual({ company: "Initech", saved: 2 });
    expect(getRole(db, ids.zoe as number)).toEqual({
      company: "Initech",
      title: "Designer",
      updatedAt: later.toISOString(),
    });
    // Already there by the user's own entry: untouched.
    expect(getRole(db, ids.hal as number)?.updatedAt).toBe(NOW.toISOString());
    expect(getRole(db, ivy)).toBeNull();
    expect(setCompanyFor(db, "Initech", [])).toEqual({ company: "Initech", saved: 0 });

    // One transaction: a failure part-way leaves nothing written.
    const run = db.run.bind(db);
    let writes = 0;
    db.run = ((sql: string, params?: never) => {
      if (sql.includes("INSERT INTO contact_roles") && ++writes === 2) throw new Error("boom");
      return run(sql, params);
    }) as typeof db.run;
    expect(() => setCompanyFor(db, "Hooli", [ids.ada as number, ids.ben as number])).toThrow();
    db.run = run;
    expect(getRole(db, ids.ada as number)).toBeNull();

    addTarget(db, "Initech");
    const [target] = listTargets(db, { today: TODAY, now: later });
    const names = target?.paths.map((p) => p.name) ?? [];
    expect(names).toEqual(expect.arrayContaining(["Zoë Ñandú", "Gail Mock", "Hal Stub"]));
  });
});
