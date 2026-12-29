import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  addDays,
  addPerson,
  ContactNotFoundError,
  dataSummary,
  deletePerson,
  lastInTouch,
  lastInTouchById,
  mergePeople,
  personRecord,
  type RolodexError,
  type SqlDatabase,
  setLastInTouch,
  timeApart,
  UsageError,
} from "../src/core/index";
import { cleanup, freshDb } from "./helpers";

const TODAY = "2026-12-29";
const NOW = new Date(`${TODAY}T12:00:00Z`);
const ago = (n: number) => addDays(TODAY, -n);

let db: SqlDatabase;
let keys = 0;

/** A hand-added person; every name in this file is unique. */
const person = (first: string, last = "Touchtest") => addPerson(db, { first, last }, NOW);

/** One interaction from an export on `day`, at a time of day so the date part is what counts. */
function talked(contactId: number, day: string): void {
  db.run(
    `INSERT INTO interactions (contact_id, kind, direction, occurred_at, source_key, import_id)
       VALUES ($id, 'message', 'in', $at, $key, 1)`,
    { id: contactId, at: `${day}T18:30:00.000Z`, key: `k${++keys}` },
  );
}

beforeEach(() => {
  db = freshDb().db;
  db.run(
    `INSERT INTO imports (id, sha256, source_name, kind, export_date, imported_at, counts)
       VALUES (1, 'x', 'test', 'complete', $d, $d, '{}')`,
    { d: TODAY },
  );
});
afterEach(cleanup);

describe("lastInTouch", () => {
  test("no known date gives null", () => {
    const id = person("Nadia");
    expect(lastInTouch(db, id)).toBeNull();
    expect(lastInTouchById(db).has(id)).toBe(false);
  });

  test("export dates only: the newest, date part", () => {
    const id = person("Ezra");
    talked(id, "2026-03-01");
    talked(id, "2026-05-02");
    expect(lastInTouch(db, id)).toEqual({ day: "2026-05-02", source: "export" });
  });

  test("hand-set only", () => {
    const id = person("Hana");
    expect(setLastInTouch(db, id, "2026-07-04", TODAY, NOW)).toEqual({
      day: "2026-07-04",
      source: "you",
    });
    expect(lastInTouchById(db).get(id)).toEqual({ day: "2026-07-04", source: "you" });
  });

  test("both: the later wins, and clearing goes back to the export", () => {
    const id = person("Bodhi");
    talked(id, "2026-05-02");
    expect(setLastInTouch(db, id, "2026-01-01", TODAY, NOW)).toEqual({
      day: "2026-05-02",
      source: "export",
    });
    expect(setLastInTouch(db, id, "2026-09-14", TODAY, NOW)?.source).toBe("you");
    expect(setLastInTouch(db, id, null, TODAY, NOW)).toEqual({
      day: "2026-05-02",
      source: "export",
    });
  });

  test("a future day is refused with its own code; today is fine", () => {
    const id = person("Futura");
    try {
      setLastInTouch(db, id, "2026-12-30", TODAY, NOW);
      throw new Error("accepted");
    } catch (e) {
      expect(e).toBeInstanceOf(UsageError);
      expect((e as RolodexError).code).toBe("DAY_IN_FUTURE");
    }
    expect(setLastInTouch(db, id, TODAY, TODAY, NOW)?.day).toBe(TODAY);
    expect(() => setLastInTouch(db, id, "2026-02-30", TODAY, NOW)).toThrow(UsageError);
    expect(() => setLastInTouch(db, 9999, TODAY, TODAY, NOW)).toThrow(ContactNotFoundError);
  });

  test("counted in the data summary and kept in the person record", () => {
    const id = person("Sumi");
    expect(dataSummary(db, TODAY).lastInTouchSet).toBe(0);
    setLastInTouch(db, id, "2026-12-01", TODAY, NOW);
    expect(dataSummary(db, TODAY).lastInTouchSet).toBe(1);
    const r = personRecord(db, id, NOW);
    expect(r?.version).toBe(5);
    expect(r?.lastInTouch).toEqual({ day: "2026-12-01", updatedAt: NOW.toISOString() });
  });
});

describe("merge and delete", () => {
  test("a merge keeps the later hand-set day", () => {
    const a = person("Mira", "Mergetest");
    const b = person("Mira", "Mergetest");
    setLastInTouch(db, a, "2026-04-01", TODAY, NOW);
    setLastInTouch(db, b, "2026-08-01", TODAY, NOW);
    const { keptId } = mergePeople(db, a, b, NOW);
    expect(lastInTouch(db, keptId)).toEqual({ day: "2026-08-01", source: "you" });
    expect(db.all("SELECT * FROM last_in_touch")).toHaveLength(1);
  });

  test("delete removes it", () => {
    const id = person("Dov");
    setLastInTouch(db, id, "2026-04-01", TODAY, NOW);
    deletePerson(db, id, NOW);
    expect(db.all("SELECT * FROM last_in_touch")).toEqual([]);
  });
});

describe("timeApart", () => {
  test("buckets and counts at 0, 29, 30, 89, 90 and 365 days", () => {
    const at: Record<string, number> = {
      Zeroday: 0,
      Twentynine: 29,
      Thirty: 30,
      Eightynine: 89,
      Ninety: 90,
      Yearlong: 365,
    };
    for (const [first, days] of Object.entries(at)) talked(person(first), ago(days));
    person("Unknown"); // no known date: never in a bucket

    const none = timeApart(db, { today: TODAY });
    expect(none.minDays).toBeNull();
    expect(none.people).toEqual([]);
    expect(none.known).toBe(6);
    expect(none.counts).toEqual([
      { minDays: 0, count: 2 },
      { minDays: 30, count: 4 },
      { minDays: 90, count: 2 },
      { minDays: 180, count: 1 },
      { minDays: 365, count: 1 },
    ]);

    const names = (minDays: number) =>
      timeApart(db, { today: TODAY, minDays }).people.map((p) => p.name.split(" ")[0]);
    expect(names(0)).toEqual(["Zeroday", "Twentynine"]);
    expect(names(30)).toEqual(["Thirty", "Eightynine", "Ninety", "Yearlong"]);
    expect(names(90)).toEqual(["Ninety", "Yearlong"]);
    expect(names(180)).toEqual(["Yearlong"]);
    expect(names(365)).toEqual(["Yearlong"]);

    const [row] = timeApart(db, { today: TODAY, minDays: 365 }).people;
    expect(row).toMatchObject({ day: ago(365), source: "export", days: 365, company: null });
  });

  test("a hand-set day moves someone out of a bucket", () => {
    const id = person("Leaver");
    talked(id, ago(200));
    expect(timeApart(db, { today: TODAY, minDays: 90 }).total).toBe(1);
    setLastInTouch(db, id, ago(10), TODAY, NOW);
    const after = timeApart(db, { today: TODAY, minDays: 90 });
    expect(after.total).toBe(0);
    expect(after.counts.map((c) => c.count)).toEqual([1, 0, 0, 0, 0]);
    expect(timeApart(db, { today: TODAY, minDays: 0 }).people.map((p) => p.id)).toEqual([id]);
  });

  test("a day after today, from an odd export date, is in no bucket", () => {
    talked(person("Tomorrow"), addDays(TODAY, 1));
    const r = timeApart(db, { today: TODAY, minDays: 0 });
    expect(r.people).toEqual([]);
    expect(r.counts.every((c) => c.count === 0)).toBe(true);
  });

  test("the limit caps the list, not the total; a bad bucket is refused", () => {
    for (const first of ["Ana", "Bea", "Cy"]) talked(person(first), ago(100));
    const r = timeApart(db, { today: TODAY, minDays: 90, limit: 2 });
    expect(r.people).toHaveLength(2);
    expect(r.total).toBe(3);
    expect(() => timeApart(db, { today: TODAY, minDays: 60 })).toThrow(UsageError);
  });

  test("no known dates at all: zero counts", () => {
    person("Blank");
    const r = timeApart(db, { today: TODAY, minDays: 30 });
    expect(r.known).toBe(0);
    expect(r.people).toEqual([]);
  });
});
