import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openExport } from "../src/core/bun";
import {
  addTarget,
  type ContactDetail,
  checkBackupSize,
  createBackup,
  getNote,
  getRole,
  importExport,
  listTargets,
  parseBackup,
  RolodexError,
  restoreBackup,
  type SqlDatabase,
  setNote,
  setRole,
  show,
} from "../src/core/index";
import { cleanup, FIXTURE_DATE, FIXTURE_DIR, freshDb } from "./helpers";

const T1 = new Date("2026-12-16T12:00:00Z");
const T2 = new Date("2026-12-17T12:00:00Z");
const T3 = new Date("2026-12-18T12:00:00Z");

async function imported(): Promise<SqlDatabase> {
  const { db } = freshDb();
  importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }), T1);
  return db;
}
const idOf = (db: SqlDatabase, name: string) => (show(db, name) as ContactDetail).id;

let db: SqlDatabase;
let text: string;
beforeEach(async () => {
  db = await imported();
  setNote(db, idOf(db, "Ada Example"), { strength: 5, note: "<b>tea</b>\nline 2 é" }, T2);
  setNote(db, idOf(db, "Ben Sample"), { strength: 2 }, T2);
  setRole(db, idOf(db, "Ada Example"), { company: "Hooli", title: "CTO" }, T2);
  setRole(db, idOf(db, "Gail Mock"), { title: "Société chef" }, T2);
  addTarget(db, "Acme, Inc.", T1);
  addTarget(db, "Nobody Corp", T1);
  text = JSON.stringify(createBackup(db, T2));
});
afterEach(cleanup);

test("round trip into an empty database, before and after importing", async () => {
  const { db: fresh } = freshDb();
  const early = restoreBackup(fresh, text, T3);
  expect(early).toEqual({
    restored: 0,
    kept: 0,
    rolesRestored: 0,
    rolesKept: 0,
    notFound: ["linkedin.com/in/test-ada", "linkedin.com/in/test-ben", "linkedin.com/in/test-gail"],
    targetsAdded: 2,
  });
  importExport(fresh, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }), T3);
  expect(restoreBackup(fresh, text, T3)).toEqual({
    restored: 2,
    kept: 0,
    rolesRestored: 2,
    rolesKept: 0,
    notFound: [],
    targetsAdded: 0,
  });
  expect(JSON.stringify(createBackup(fresh, T2))).toBe(text);
  expect(listTargets(fresh, { now: T2 })).toEqual(listTargets(db, { now: T2 }));
});

test("holds no names or emails of contacts, and no database ids", () => {
  expect(text).not.toContain("Example");
  expect(text).not.toContain("@");
  expect(Object.keys(JSON.parse(text).notes[0]).sort()).toEqual([
    "note",
    "profileKey",
    "strength",
    "updatedAt",
  ]);
  expect(text).not.toContain("Gail");
  expect(Object.keys(JSON.parse(text).roles[0]).sort()).toEqual([
    "company",
    "profileKey",
    "title",
    "updatedAt",
  ]);
});

test("roles round trip, newest wins, and a future date counts as now", async () => {
  const ada = idOf(db, "Ada Example");
  const gail = idOf(db, "Gail Mock");
  setRole(db, ada, { company: "Newer Co" }, T3);
  db.run("UPDATE contact_roles SET updated_at = $t, title = 'old' WHERE contact_id = $id", {
    t: T1.toISOString(),
    id: gail,
  });
  expect(restoreBackup(db, text, T3)).toMatchObject({ rolesRestored: 1, rolesKept: 1 });
  expect(getRole(db, ada)?.company).toBe("Newer Co");
  expect(getRole(db, gail)).toEqual({
    company: null,
    title: "Société chef",
    updatedAt: T2.toISOString(),
  });

  const other = await imported();
  restoreBackup(other, text.replaceAll(T2.toISOString(), "2999-01-01T00:00:00.000Z"), T2);
  const there = idOf(other, "Ada Example");
  expect(getRole(other, there)).toEqual({
    company: "Hooli",
    title: "CTO",
    updatedAt: T2.toISOString(),
  });
  setRole(other, there, { title: "CEO" }, T3);
  expect(restoreBackup(other, text, T3)).toMatchObject({ rolesRestored: 0, rolesKept: 2 });
  expect(getRole(other, there)?.title).toBe("CEO");
});

test("version 1 files still restore", async () => {
  const v1 = JSON.parse(text);
  v1.version = 1;
  v1.roles = "a version 1 file has no roles";
  const other = await imported();
  expect(restoreBackup(other, JSON.stringify(v1), T3)).toMatchObject({
    restored: 2,
    rolesRestored: 0,
    targetsAdded: 2,
  });
  expect(createBackup(other, T3).roles).toEqual([]);
});

test("the newer note wins", () => {
  const ada = idOf(db, "Ada Example");
  const ben = idOf(db, "Ben Sample");
  setNote(db, ada, { note: "newer here" }, T3);
  db.run("UPDATE contact_notes SET updated_at = $t, strength = 1 WHERE contact_id = $id", {
    t: T1.toISOString(),
    id: ben,
  });
  expect(restoreBackup(db, text, T3)).toMatchObject({ restored: 1, kept: 1, targetsAdded: 0 });
  expect(getNote(db, ada)?.note).toBe("newer here");
  expect(getNote(db, ben)?.strength).toBe(2);
});

test("a date in the future counts as now, so later edits still win", async () => {
  const other = await imported();
  restoreBackup(other, text.replaceAll(T2.toISOString(), "2999-01-01T00:00:00.000Z"), T2);
  const ada = idOf(other, "Ada Example");
  expect(getNote(other, ada)?.updatedAt).toBe(T2.toISOString());
  setNote(other, ada, { note: "edited" }, T3);
  expect(restoreBackup(other, text, T3).restored).toBe(0);
  expect(getNote(other, ada)?.note).toBe("edited");
});

describe("untrusted files", () => {
  const code = (t: string) => {
    try {
      parseBackup(t);
      return "ok";
    } catch (e) {
      expect(e).toBeInstanceOf(RolodexError);
      expect((e as Error).message).not.toContain("SECRET");
      return (e as RolodexError).code;
    }
  };
  const edit = (
    fn: (b: Record<string, unknown> & { notes: object[]; targets: object[] }) => void,
  ) => {
    const b = JSON.parse(text);
    fn(b);
    return JSON.stringify(b);
  };

  test("accepts its own output, with or without a byte order mark", () => {
    expect(code(text)).toBe("ok");
    expect(code(`\uFEFF${text}`)).toBe("ok");
  });

  test("refuses damaged files", () => {
    for (const bad of ["", "SECRET", text.slice(0, -5), "null", "[]", "{}", '"x"']) {
      expect(code(bad)).toBe("BACKUP_ERROR");
    }
    expect(code(edit((b) => Object.assign(b, { format: "SECRET" })))).toBe("BACKUP_ERROR");
    expect(code(edit((b) => Object.assign(b, { version: "1" })))).toBe("BACKUP_ERROR");
    expect(code(edit((b) => Object.assign(b, { notes: {} })))).toBe("BACKUP_ERROR");
  });

  test("refuses a newer version by its own code", () => {
    expect(code(edit((b) => Object.assign(b, { version: 3 })))).toBe("BACKUP_TOO_NEW");
  });

  test("checks every field", () => {
    for (const bad of [
      { strength: 6 },
      { strength: "5" },
      { strength: undefined },
      { note: 5 },
      { note: `SECRET${"x".repeat(5000)}` },
      { strength: null, note: "  " },
      { profileKey: "https://evil.example/SECRET" },
      { profileKey: null },
      { updatedAt: "yesterday" },
      { updatedAt: "2026-02-31T00:00:00.000Z" },
    ]) {
      expect(code(edit((b) => Object.assign(b.notes[0] as object, bad)))).toBe("BACKUP_ERROR");
    }
    for (const bad of [{ name: "" }, { name: 1 }, { name: "y".repeat(201) }, { createdAt: 0 }]) {
      expect(code(edit((b) => Object.assign(b.targets[0] as object, bad)))).toBe("BACKUP_ERROR");
    }
  });

  test("checks every role field", () => {
    for (const bad of [
      { company: null, title: null },
      { company: null, title: "   " },
      { company: ",,,", title: null },
      { company: 5 },
      { title: ["x"] },
      { company: `SECRET${"x".repeat(201)}` },
      { title: `SECRET${"x".repeat(201)}` },
      { profileKey: "https://evil.example/SECRET" },
      { profileKey: undefined },
      { updatedAt: "yesterday" },
      { updatedAt: null },
    ]) {
      expect(code(edit((b) => Object.assign((b.roles as object[])[0] as object, bad)))).toBe(
        "BACKUP_ERROR",
      );
    }
    for (const roles of [undefined, null, {}, "x"]) {
      expect(code(edit((b) => Object.assign(b, { roles })))).toBe("BACKUP_ERROR");
    }
    expect(code(edit((b) => Object.assign(b, { roles: [5] })))).toBe("BACKUP_ERROR");
  });

  test("refuses oversized files before parsing", () => {
    expect(() => checkBackupSize(50 * 1024 * 1024)).not.toThrow();
    expect(() => checkBackupSize(50 * 1024 * 1024 + 1)).toThrow(/size limit/);
  });

  test("one bad entry changes nothing", async () => {
    const other = await imported();
    const bad = edit((b) => b.notes.push({ profileKey: "x" }));
    expect(() => restoreBackup(other, bad, T3)).toThrow(RolodexError);
    expect(createBackup(other, T3)).toMatchObject({ notes: [], targets: [] });
  });
});
