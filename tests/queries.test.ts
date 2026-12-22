import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { openExport } from "../src/core/bun";
import type { ContactDetail, ContactMatch, SqlDatabase } from "../src/core/index";
import {
  importExport,
  lostTouch,
  show,
  showById,
  stats,
  UsageError,
  where,
  whoAt,
} from "../src/core/index";
import { levenshtein } from "../src/core/queries";
import { writeFolder } from "./fixtures/generate";
import {
  cleanup,
  FIXTURE_DATE,
  FIXTURE_DIR,
  fixtureFiles,
  freshDb,
  tmpDir,
  withEdit,
} from "./helpers";

const NOW = new Date("2026-12-17T12:00:00Z");
let db: SqlDatabase;

beforeEach(async () => {
  db = freshDb().db;
  importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }), NOW);
});
afterEach(cleanup);

/** Second, later export where Eve moved from Globex to Hooli. */
async function eveMoves() {
  const files = withEdit(
    fixtureFiles(),
    "Connections.csv",
    "Globex,Recruiter",
    "Hooli,Talent Lead",
  );
  const dir = writeFolder(join(tmpDir(), "Complete_LinkedInDataExport_12-21-2026"), files);
  importExport(db, await openExport(dir), NOW);
}

const names = (rows: { name: string }[]) => rows.map((r) => r.name);

describe("whoAt", () => {
  test("whoAt exact", () => {
    expect(names(whoAt(db, "Globex")).sort()).toEqual(["Chloé Exemplo", "Eve Demo"]);
  });

  test("whoAt suffix-insensitive (Acme Inc = acme)", () => {
    const rows = whoAt(db, "Acme Inc");
    expect(names(rows)).toContain("Ada Example");
    expect(rows.find((r) => r.name === "Ada Example")?.company).toBe("Acme, Inc.");
  });

  test("whoAt token match", () => {
    expect(names(whoAt(db, "robotics"))).toEqual(["Ben Sample"]);
  });

  test("whoAt typo within 2", () => {
    expect(names(whoAt(db, "Initek"))).toEqual(["Dan Placeholder"]);
    expect(whoAt(db, "Zzzzzzz")).toEqual([]);
  });

  test("whoAt flags former employees", async () => {
    await eveMoves();
    const rows = whoAt(db, "globex");
    expect(rows.map((r) => [r.name, r.status])).toEqual([
      ["Chloé Exemplo", "current"],
      ["Eve Demo", "former"],
    ]);
    expect(rows[1]?.title).toBe("Recruiter");
    expect(names(whoAt(db, "hooli"))).toContain("Eve Demo");
  });

  test("whoAt current-only", async () => {
    await eveMoves();
    expect(names(whoAt(db, "globex", { includeFormer: false }))).toEqual(["Chloé Exemplo"]);
  });

  test("whoAt sorts by last interaction", () => {
    // Ada (2026-12-11) before Ben (2025-01-15) via token match on "acme".
    expect(names(whoAt(db, "acme"))).toEqual(["Ada Example", "Ben Sample"]);
  });

  test("whoAt exact skips similar companies", () => {
    // "acme" also matches Ben's company by token; exact opens only the one picked.
    expect(names(whoAt(db, "Acme, Inc.", { exact: true }))).toEqual(["Ada Example"]);
    expect(whoAt(db, "Initek", { exact: true })).toEqual([]);
    for (const c of where(db).companies) {
      expect(whoAt(db, c.company, { exact: true, includeFormer: false })).toHaveLength(c.count);
    }
  });

  test("whoAt empty query is a usage error", () => {
    expect(() => whoAt(db, " , ")).toThrow(UsageError);
  });
});

describe("lostTouch", () => {
  test("lostTouch ranks by score with fixed now", () => {
    const rows = lostTouch(db, { now: NOW });
    expect(names(rows)).toEqual([
      "Hal Stub",
      "Chloé Exemplo",
      "Ivy Visitor",
      "Dan Placeholder",
      "Ben Sample",
    ]);
    const dan = rows.find((r) => r.name === "Dan Placeholder");
    expect(dan?.interactions).toBe(2);
    expect(dan?.daysSince).toBe(472);
    expect(dan?.score).toBeCloseTo(Math.log2(3) * 472, 1);
  });

  test("lostTouch respects minDays", () => {
    const rows = lostTouch(db, { now: NOW, minDays: 60 });
    expect(names(rows)).toContain("Jo Visitor");
    expect(names(rows)).not.toContain("Ada Example");
    expect(lostTouch(db, { now: NOW, minDays: 2000 })).toEqual([]);
    expect(lostTouch(db, { now: NOW, limit: 2 })).toHaveLength(2);
  });
});

describe("where", () => {
  test("where groups and counts", () => {
    const res = where(db);
    expect(res.companies[0]).toEqual({
      company: "Globex",
      count: 2,
      topTitles: ["Designer", "Recruiter"],
    });
    expect(res.companies).toHaveLength(6);
    expect(where(db, { limit: 2 }).companies).toHaveLength(2);
  });

  test("where reports unknown separately", () => {
    const res = where(db);
    expect(res.unknown).toBe(1);
    expect(res.companies.map((c) => c.company)).not.toContain("(unknown)");
  });
});

describe("show", () => {
  test("show by url", () => {
    const res = show(db, "https://www.linkedin.com/in/test-ada/") as ContactDetail;
    expect(Array.isArray(res)).toBe(false);
    expect(res.name).toBe("Ada Example");
    expect(res.email).toBe("ada@example.com");
    expect(res.current).toEqual({ company: "Acme, Inc.", title: "Staff Engineer" });
    expect(res.interactions).toEqual({
      total: 3,
      byKind: { invitation: 1, message: 2 },
      first: "2026-12-07",
      last: "2026-12-11T09:00:00Z",
    });
  });

  test("show by name returns matches", () => {
    const res = show(db, "ex") as ContactMatch[];
    expect(Array.isArray(res)).toBe(true);
    expect(names(res).sort()).toEqual(["Ada Example", "Chloé Exemplo"]);
    const one = show(db, "chloé") as ContactDetail;
    expect(one.name).toBe("Chloé Exemplo");
    expect(one.history).toEqual([
      { company: "Globex Corporation", title: "Designer", observedOn: FIXTURE_DATE, byYou: false },
    ]);
    expect(show(db, "nobody-like-this")).toEqual([]);
    expect(show(db, "100%")).toEqual([]);
  });

  test("show history newest first", async () => {
    await eveMoves();
    const eve = show(db, "Eve Demo") as ContactDetail;
    expect(eve.history.map((h) => h.company)).toEqual(["Hooli", "Globex"]);
    expect(eve.current?.company).toBe("Hooli");
  });
});

describe("showById", () => {
  test("showById matches show", () => {
    const ada = show(db, "https://www.linkedin.com/in/test-ada/") as ContactDetail;
    expect(showById(db, ada.id)).toEqual(ada);
    for (const r of [...whoAt(db, "globex"), ...lostTouch(db, { now: NOW })]) {
      expect(showById(db, r.id)?.name).toBe(r.name);
    }
    for (const m of show(db, "ex") as ContactMatch[]) expect(showById(db, m.id)?.name).toBe(m.name);
    expect(showById(db, 999_999)).toBeNull();
  });
});

describe("stats", () => {
  test("stats after import", () => {
    const s = stats(db);
    expect(s.contacts).toBe(10);
    expect(s.connections).toBe(8);
    expect(s.withCurrentCompany).toBe(7);
    expect(s.selfUrlSet).toBe(true);
    expect(s.imports).toHaveLength(1);
    expect(s.imports[0]?.exportDate).toBe(FIXTURE_DATE);
    expect(s.imports[0]?.counts.interactions).toBe(10);
  });
});

test("levenshtein", () => {
  expect(levenshtein("initech", "initek")).toBe(2);
  expect(levenshtein("abc", "abc")).toBe(0);
  expect(levenshtein("a", "abcdef", 2)).toBe(3);
});
