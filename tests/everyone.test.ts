import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  addPerson,
  deletePerson,
  EVERYONE_CSV_HEADER,
  everyone,
  everyoneCsv,
  parseCsv,
  type SqlDatabase,
  setLastInTouch,
  setNote,
} from "../src/core/index";
import { cleanup, freshDb } from "./helpers";

const TODAY = "2026-12-29";
const NOW = new Date(`${TODAY}T12:00:00Z`);

let db: SqlDatabase;
beforeEach(() => {
  db = freshDb().db;
});
afterEach(cleanup);

/** A hand-added person. Every name in this file is unique. */
const person = (first: string, last: string, company: string | null = null, title?: string) =>
  addPerson(db, { first, last, company, title: title ?? null }, NOW);

/** A connection from an export, with an email address, inserted as an import would. */
function connection(first: string, last: string, email: string | null = null): number {
  const r = db.get<{ id: number }>(
    `INSERT INTO contacts (profile_key, profile_url, first_name, last_name, email, connected_on,
                           is_connection)
       VALUES ($k, $k, $first, $last, $email, '2024-05-01', 1) RETURNING id`,
    { k: `https://www.linkedin.com/in/everyone-${first}-${last}`, first, last, email },
  );
  return (r as { id: number }).id;
}

const names = (filter?: string) => everyone(db, { filter }).people.map((p) => p.name);

describe("everyone (F-235)", () => {
  test("everyone, sorted by name then id, hand-added and connections alike", () => {
    const zed = person("Zed", "Everyone", "Acme", "Engineer");
    const amy = connection("amy", "Listwide");
    const bo1 = person("Bo", "Everyone");
    const bo2 = person("Bo", "Everyone");
    const r = everyone(db);
    expect(r.people.map((p) => p.id)).toEqual([amy, bo1, bo2, zed]);
    expect(r.total).toBe(4);
    expect(r.people[0]).toEqual({
      id: amy,
      name: "amy Listwide",
      company: null,
      title: null,
      isConnection: true,
      addedByYou: null,
      lastInTouch: null,
    });
    expect(r.people[3]).toMatchObject({
      company: "Acme",
      title: "Engineer",
      isConnection: false,
      addedByYou: TODAY,
    });
  });

  test("paging: offset, limit, total; an offset past the end gives an empty page", () => {
    for (let i = 0; i < 12; i++) person(`P${String(i).padStart(2, "0")}`, "Pager");
    const page = everyone(db, { offset: 5, limit: 4 });
    expect(page.people.map((p) => p.name)).toEqual([
      "P05 Pager",
      "P06 Pager",
      "P07 Pager",
      "P08 Pager",
    ]);
    expect(page).toMatchObject({ total: 12, offset: 5, limit: 4 });
    expect(everyone(db, { offset: 50 })).toMatchObject({ people: [], total: 12 });
    expect(everyone(db, { limit: 1000 }).limit).toBe(200);
    expect(everyone(db, { limit: 0 }).limit).toBe(1);
    expect(everyone(db).limit).toBe(100);
  });

  test("the filter matches the name or the current company, accents kept", () => {
    person("Zoë", "Ñandú", "Globex");
    person("Zoe", "Nandu", "Ñandú Labs");
    person("Ivy", "Filtertest", "Initech");
    expect(names("zoë")).toEqual(["Zoë Ñandú"]);
    expect(names("ñandú")).toEqual(["Zoe Nandu", "Zoë Ñandú"]);
    expect(names("GLOBEX")).toEqual(["Zoë Ñandú"]);
    expect(names("initech")).toEqual(["Ivy Filtertest"]);
    expect(names("  ")).toHaveLength(3);
    expect(everyone(db, { filter: "nobody here" })).toMatchObject({ people: [], total: 0 });
  });

  test("last in touch; deleted people are gone", () => {
    const a = person("Lia", "Touched");
    const b = person("Dee", "Deleted");
    setLastInTouch(db, a, "2026-11-02", TODAY, NOW);
    deletePerson(db, b, NOW);
    expect(everyone(db).people.map((p) => [p.id, p.lastInTouch])).toEqual([[a, "2026-11-02"]]);
  });

  test("10,000 people in under 500 ms", () => {
    db.transaction(() => {
      for (let i = 0; i < 10_000; i++) {
        db.run(
          `INSERT INTO contacts (profile_key, profile_url, first_name, last_name, is_connection)
             VALUES ($k, $k, $f, $l, 1)`,
          { k: `https://www.linkedin.com/in/perf-${i}`, f: `F${i % 97}`, l: `L${i}` },
        );
      }
    });
    const start = performance.now();
    const r = everyone(db, { offset: 5000, filter: "f1" });
    const page = everyone(db, { offset: 9900 });
    const ms = performance.now() - start;
    expect(page.people).toHaveLength(100);
    expect(r.total).toBeGreaterThan(0);
    expect(ms).toBeLessThan(500);
  });
});

describe("everyoneCsv (F-235)", () => {
  test("an empty database gives the header only, with a BOM and CRLF", () => {
    const { text, count } = everyoneCsv(db);
    expect(count).toBe(0);
    expect(text).toBe(`\uFEFF${EVERYONE_CSV_HEADER.join(",")}\r\n`);
  });

  test("columns, order, quoting, accents and email; parses back", () => {
    const c = connection("Ada", "Csvtest", "ada@example.com");
    const p = person("Zoë", "Ñandú", "Acme, Inc.", 'The "Lead"');
    setNote(db, p, { strength: 4, note: "never in the file" }, NOW);
    setLastInTouch(db, c, "2026-10-10", TODAY, NOW);
    const { text, count } = everyoneCsv(db);
    expect(count).toBe(2);
    expect(text).not.toContain("never in the file");
    expect(text).toContain('"Acme, Inc.","The ""Lead"""');
    const rows = parseCsv(text, "everyone.csv");
    expect(rows[0]).toEqual(EVERYONE_CSV_HEADER);
    expect(rows[1]).toEqual([
      "Ada",
      "Csvtest",
      "",
      "",
      "yes",
      "",
      "2024-05-01",
      "2026-10-10",
      "",
      "https://www.linkedin.com/in/everyone-Ada-Csvtest",
      "ada@example.com",
    ]);
    expect(rows[2]).toEqual([
      "Zoë",
      "Ñandú",
      "Acme, Inc.",
      'The "Lead"',
      "no",
      TODAY,
      "",
      "",
      "4",
      "",
      "",
    ]);
  });

  test("a formula in a cell can't run: it gets a leading quote", () => {
    person('=HYPERLINK("http://x")', "Formula", "+1 Corp", "-dash");
    person("@sum", "Formula");
    const rows = parseCsv(everyoneCsv(db).text, "everyone.csv");
    const cells = rows.slice(1).flatMap((r) => r.slice(0, 4));
    expect(cells).toContain(`'=HYPERLINK("http://x")`);
    expect(cells).toContain("'+1 Corp");
    expect(cells).toContain("'-dash");
    expect(cells).toContain("'@sum");
  });
});

test("everyoneCsv writes a stored profile link as a full address", () => {
  addPerson(
    db,
    { first: "Lin", last: "Linktest", profileUrl: "https://www.linkedin.com/in/lin-linktest/" },
    NOW,
  );
  const [, row] = parseCsv(everyoneCsv(db).text, "everyone.csv");
  expect(row?.[9]).toBe("https://linkedin.com/in/lin-linktest");
});
