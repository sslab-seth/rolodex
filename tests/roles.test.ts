import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openExport } from "../src/core/bun";
import {
  addTarget,
  type ContactDetail,
  fillInList,
  getRole,
  importExport,
  isThin,
  listTargets,
  openExportBytes,
  RolodexError,
  type SqlDatabase,
  setNote,
  setRole,
  show,
  showById,
  stats,
  UsageError,
  where,
  whoAt,
} from "../src/core/index";
import { generateExport, toZip } from "../src/sample/generate";
import { cleanup, count, FIXTURE_DATE, FIXTURE_DIR, fixtureFiles, freshDb } from "./helpers";

const NOW = new Date("2026-12-17T12:00:00Z");
const LATER = new Date("2026-12-18T12:00:00Z");
const THIN_NAME = "Complete_LinkedInDataExport_12-21-2026.zip";

/** The basic fixture as LinkedIn exports it since December 20, 2026: no email, company or title. */
function thinFixture(): Uint8Array {
  const files = fixtureFiles();
  const rows = [
    "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
    "Ada,Example,https://www.linkedin.com/in/test-ada,,,,07 Dec 2026",
    "Ben,Sample,https://www.linkedin.com/in/test-ben,,,,15 Mar 2025",
    "Chloé,Exemplo,https://www.linkedin.com/in/test-chlo%C3%A9,,,,01 Jan 2024",
    "Dan,Placeholder,https://www.linkedin.com/in/test-dan,,,,10 Feb 2023",
    "Eve,Demo,https://www.linkedin.com/in/test-eve,,,,20 Jun 2022",
    "Finn,Fixture,,,,,05 May 2021",
    "Gail,Mock,https://www.linkedin.com/in/test-gail,,,,11 Nov 2020",
    "Hal,Stub,https://www.linkedin.com/in/test-hal,,,,03 Mar 2020",
  ];
  files.set("Connections.csv", `Notes:\n"Thin."\n\n${rows.join("\n")}\n`);
  return toZip(files);
}

const importThin = async (db: SqlDatabase, at = LATER) =>
  importExport(db, await openExportBytes(thinFixture(), THIN_NAME), at);
const importFull = async (db: SqlDatabase, exportDate = FIXTURE_DATE, sha256?: string) => {
  const src = await openExport(FIXTURE_DIR, { exportDate });
  return importExport(db, sha256 ? { ...src, sha256 } : src, NOW);
};
const idOf = (db: SqlDatabase, name: string) => (show(db, name) as ContactDetail).id;
const names = (rows: { name: string }[]) => rows.map((r) => r.name);

let db: SqlDatabase;
afterEach(cleanup);

describe("setRole", () => {
  let ada: number;
  beforeEach(async () => {
    db = freshDb().db;
    await importFull(db);
    ada = idOf(db, "Ada Example");
  });

  test("set company and title separately, keeping the other", () => {
    setRole(db, ada, { company: "  Hooli  " }, NOW);
    setRole(db, ada, { title: "Chief\n Tea  Officer" }, LATER);
    expect({ ...getRole(db, ada) }).toEqual({
      company: "Hooli",
      title: "Chief Tea Officer",
      updatedAt: LATER.toISOString(),
    });
    setRole(db, ada, { title: null }, LATER);
    expect(getRole(db, ada)?.company).toBe("Hooli");
  });

  test("clearing both removes the row; a blank company clears it", () => {
    setRole(db, ada, { company: "Hooli", title: "CTO" }, NOW);
    expect(setRole(db, ada, { company: "   " }, NOW)).toMatchObject({
      company: null,
      title: "CTO",
    });
    expect(setRole(db, ada, { title: null }, NOW)).toBeNull();
    expect(count(db, "SELECT COUNT(*) AS n FROM contact_roles")).toBe(0);
    expect(setRole(db, ada, { company: null, title: "" }, NOW)).toBeNull();
    expect(() =>
      db.run("INSERT INTO contact_roles VALUES ($id, NULL, NULL, NULL, 'x')", { id: ada }),
    ).toThrow();
  });

  test("saving the same values keeps the date", () => {
    setRole(db, ada, { company: "Hooli", title: "CTO" }, NOW);
    setRole(db, ada, { company: "Hooli ", title: " CTO" }, LATER);
    expect(getRole(db, ada)?.updatedAt).toBe(NOW.toISOString());
  });

  test("refuses an unknown contact, an empty company and over-long text, changing nothing", () => {
    setRole(db, ada, { company: "Hooli", title: "CTO" }, NOW);
    expect(() => setRole(db, 999_999, { company: "Hooli" }, NOW)).toThrow(
      expect.objectContaining({ code: "CONTACT_NOT_FOUND" }),
    );
    expect(() => setRole(db, ada, { company: ",,," }, LATER)).toThrow(UsageError);
    expect(() => setRole(db, ada, { company: "x".repeat(201) }, LATER)).toThrow(/too long/);
    expect(() => setRole(db, ada, { title: "y".repeat(201) }, LATER)).toThrow(
      "job title is too long",
    );
    setRole(db, ada, { company: "x".repeat(200), title: "y".repeat(200) }, NOW);
    expect(getRole(db, ada)?.company).toHaveLength(200);
    setRole(db, ada, { company: "Hooli", title: "CTO" }, NOW);
    expect(getRole(db, ada)).toEqual({
      company: "Hooli",
      title: "CTO",
      updatedAt: NOW.toISOString(),
    });
  });

  test("keeps non-ASCII names and drops control characters", () => {
    setRole(db, ada, { company: "Société Générale", title: "\u0007\u001b[31m" }, NOW);
    expect(getRole(db, ada)).toMatchObject({ company: "Société Générale", title: "[31m" });
    setRole(db, ada, { company: "株式会社トヨタ" }, NOW);
    expect(whoAt(db, "株式会社トヨタ").map((p) => p.id)).toEqual([ada]);
  });

  test("a hand-entered role wins over any export, and an import never changes it", async () => {
    setRole(db, ada, { company: "Hooli", title: "CTO" }, NOW);
    const role = getRole(db, ada);
    expect((await importThin(db)).status).toBe("imported");
    expect((await importFull(db, "2026-12-22", "later-full")).status).toBe("imported");
    expect(getRole(db, ada)).toEqual(role);
    expect(showById(db, ada)?.current).toEqual({ company: "Hooli", title: "CTO" });
    expect(count(db, "SELECT COUNT(*) AS n FROM contact_roles")).toBe(1);
    expect(
      count(
        db,
        "SELECT COUNT(*) AS n FROM (SELECT contact_id FROM current_employment GROUP BY contact_id HAVING COUNT(*) > 1)",
      ),
    ).toBe(0);
  });

  test("who-at, where and targets find people by a hand-entered company", () => {
    const gail = idOf(db, "Gail Mock"); // no company in the export
    setRole(db, gail, { company: "Vandelay Industries", title: "Importer" }, NOW);
    setRole(db, ada, { company: "Hooli" }, NOW);
    expect(whoAt(db, "Vandelay")).toMatchObject([
      { id: gail, company: "Vandelay Industries", title: "Importer", status: "current" },
    ]);
    const hooli = whoAt(db, "Hooli");
    expect(hooli.find((p) => p.id === ada)).toMatchObject({ status: "current", title: null });
    expect(whoAt(db, "Acme, Inc.").find((p) => p.id === ada)?.status).toBe("former");
    expect(where(db).companies).toContainEqual({
      company: "Vandelay Industries",
      count: 1,
      topTitles: ["Importer"],
    });
    addTarget(db, "Vandelay", NOW);
    expect(listTargets(db, { now: NOW })[0]?.paths.map((p) => p.id)).toEqual([gail]);
  });

  test("a title-only role keeps the imported company as current", () => {
    setRole(db, ada, { title: "Principal Engineer" }, NOW);
    expect(showById(db, ada)?.current).toEqual({
      company: "Acme, Inc.",
      title: "Principal Engineer",
    });
    expect(whoAt(db, "Acme, Inc.").find((p) => p.id === ada)).toMatchObject({
      status: "current",
      title: "Principal Engineer",
    });
    expect(fillInList(db, { now: NOW }).people.some((p) => p.id === ada)).toBe(false);
    expect(stats(db)).toMatchObject({ companiesByYou: 0 });
    // A company you enter still wins, and clearing it brings the imported one back.
    setRole(db, ada, { company: "Hooli" }, LATER);
    expect(showById(db, ada)?.current?.company).toBe("Hooli");
    setRole(db, ada, { company: null }, LATER);
    expect(showById(db, ada)?.current?.company).toBe("Acme, Inc.");
  });

  test("job history lists imported jobs and the hand-entered one, marked byYou", () => {
    setRole(db, ada, { company: "Hooli", title: "CTO" }, NOW);
    const d = showById(db, ada) as ContactDetail;
    expect(d.history).toEqual([
      { company: "Hooli", title: "CTO", observedOn: "2026-12-17", byYou: true },
      { company: "Acme, Inc.", title: "Staff Engineer", observedOn: FIXTURE_DATE, byYou: false },
    ]);
    expect(d.role).toEqual({ company: "Hooli", title: "CTO", updatedAt: NOW.toISOString() });
  });
});

describe("fill-in list", () => {
  beforeEach(async () => {
    db = freshDb().db;
    await importThin(db, NOW);
  });

  test("a title-only role keeps the person on the fill-in list", () => {
    const ada = idOf(db, "Ada Example");
    setRole(db, ada, { title: "Staff Engineer" }, NOW);
    const list = fillInList(db, { now: NOW });
    expect(list.people.find((p) => p.id === ada)).toMatchObject({ title: "Staff Engineer" });
    expect(list).toMatchObject({ total: 8, filled: 0 });
    setRole(db, ada, { company: "Acme" }, NOW);
    expect(fillInList(db, { now: NOW })).toMatchObject({ total: 7, filled: 1 });
  });

  test("fill-in list ranks by strength, then recent contact, then count; clamps the limit", () => {
    // Eve and Finn: same strength and same last contact, Eve with more.
    const importId = count(db, "SELECT MAX(id) AS n FROM imports");
    const add = (name: string, key: string) =>
      db.run(
        `INSERT INTO interactions (contact_id, kind, direction, occurred_at, source_key, import_id)
           VALUES ($id, 'message', 'out', '2020-01-01T00:00:00Z', $key, $imp)`,
        { id: idOf(db, name), key, imp: importId },
      );
    add("Eve Demo", "t1");
    add("Eve Demo", "t2");
    add("Finn Fixture", "t3");
    const order = [
      "Ada Example", // estimate 4
      "Dan Placeholder", // 3
      "Ben Sample", // 2, last 2025-01-15
      "Chloé Exemplo", // 2, last 2024-02-02
      "Hal Stub", // 2, last 2023-05-01
      "Eve Demo", // 2, last 2020-01-01, two
      "Finn Fixture", // 2, last 2020-01-01, one
      "Gail Mock", // 1
    ];
    const list = fillInList(db, { now: NOW });
    expect(names(list.people)).toEqual(order);
    expect(list.people[0]).toMatchObject({
      strength: null,
      estimate: 4,
      interactions: 3,
      lastInteraction: "2026-12-11T09:00:00Z",
      connectedOn: "2026-12-07",
    });
    expect(JSON.stringify(list)).not.toContain("@");

    setNote(db, idOf(db, "Gail Mock"), { strength: 5 }, NOW);
    expect(names(fillInList(db, { now: NOW }).people)[0]).toBe("Gail Mock");
    expect(fillInList(db, { now: NOW, limit: 0 }).people).toHaveLength(1);
    expect(fillInList(db, { now: NOW, limit: 3 }).people).toHaveLength(3);
  });

  test("the limit is 50 by default and 150 at most", async () => {
    const { db: big } = freshDb();
    const zip = toZip(generateExport({ seed: 7, connections: 180, messages: 300, thin: true }));
    importExport(big, await openExportBytes(zip, THIN_NAME), NOW);
    expect(fillInList(big, { now: NOW }).people).toHaveLength(50);
    const all = fillInList(big, { now: NOW, limit: 1000 });
    expect([all.total, all.people.length]).toEqual([180, 150]);
  });

  test("fill-in list counts total and filled; isThin is true for a thin-only database", () => {
    expect(fillInList(db, { now: NOW })).toMatchObject({ total: 8, filled: 0 });
    expect(stats(db)).toMatchObject({ companiesFromExports: 0, companiesByYou: 0 });
    expect(isThin(stats(db))).toBe(true);
  });

  test("isThin stays true after hand entries; false once an export lists companies", async () => {
    setRole(db, idOf(db, "Ada Example"), { company: "Acme" }, NOW);
    expect(stats(db)).toMatchObject({ companiesByYou: 1, withCurrentCompany: 1 });
    expect(isThin(stats(db))).toBe(true);
    await importFull(db);
    expect(isThin(stats(db))).toBe(false);
    expect(stats(db).companiesFromExports).toBe(7);
    expect(isThin({ ...stats(db), connections: 0, companiesFromExports: 0 })).toBe(false);
  });
});

test("errors are RolodexErrors without the text given", () => {
  let error: unknown;
  try {
    setRole(freshDb().db, 1, { title: `SECRET${"x".repeat(300)}` });
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(RolodexError);
  expect((error as Error).message).not.toContain("SECRET");
});
