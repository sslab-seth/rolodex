import { afterEach, describe, expect, test } from "bun:test";
import { openExport } from "../src/core/bun";
import {
  addPerson,
  addTarget,
  dataSummary,
  deletePerson,
  dismissMerge,
  formatBytes,
  getLastBackup,
  importExport,
  recordBackup,
  type SqlDatabase,
  setNote,
  setOutreach,
  setPitch,
  setRole,
  setSearchRole,
  show,
  skipReconnect,
} from "../src/core/index";
import { cleanup, FIXTURE_DATE, FIXTURE_DIR, freshDb } from "./helpers";

afterEach(cleanup);

const T1 = new Date("2026-12-20T15:30:00Z");
const idOf = (db: SqlDatabase, name: string) => (show(db, name) as { id: number }).id;

describe("your data", () => {
  test("dataSummary on an empty database is all zeros, with bytes > 0 and lastBackupAt null", () => {
    const { db } = freshDb();
    const s = dataSummary(db, "2026-12-20");
    expect(s).toMatchObject({
      contacts: 0,
      connections: 0,
      addedByYou: 0,
      notes: 0,
      strengths: 0,
      roles: 0,
      targets: 0,
      outreach: 0,
      reconnectSkips: 0,
      deletedPeople: 0,
      notSame: 0,
      imports: 0,
      latestExport: null,
      searchRoleSet: false,
      pitchSet: false,
      lastBackupAt: null,
    });
    expect(s.bytes).toBeGreaterThan(0);
  });

  test("dataSummary counts every kind", async () => {
    const { db } = freshDb();
    importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }));
    const ada = idOf(db, "Ada Example");
    setNote(db, ada, { note: "met at a conference", strength: 4 }, T1);
    setNote(db, idOf(db, "Ben Sample"), { strength: 2 }, T1);
    setRole(db, ada, { company: "Hooli", title: "CTO" }, T1);
    addTarget(db, "Acme", T1);
    setOutreach(db, ada, { stage: "contacted" }, T1, "2026-12-20");
    const zoe = addPerson(db, { first: "Zoë", last: "Hand" }, T1);
    const ada2 = addPerson(db, { first: "Ada", last: "Example" }, T1);
    dismissMerge(db, ada2, ada, T1);
    deletePerson(db, idOf(db, "Eve Demo"), T1);
    setSearchRole(db, "Product Manager");
    setPitch(db, "I build things.");
    const s = dataSummary(db, "2026-12-20");
    expect(s).toMatchObject({
      contacts: 11,
      connections: 7,
      addedByYou: 2,
      notes: 1,
      strengths: 2,
      roles: 1,
      targets: 1,
      outreach: 1,
      deletedPeople: 1,
      notSame: 1,
      imports: 1,
      latestExport: FIXTURE_DATE,
      searchRoleSet: true,
      pitchSet: true,
    });
    expect(zoe).toBeGreaterThan(0);
  });

  test("dataSummary counts only skips still active today", async () => {
    const { db } = freshDb();
    importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }));
    skipReconnect(db, idOf(db, "Ada Example"), "2026-12-20");
    skipReconnect(db, idOf(db, "Ben Sample"), "2026-12-10");
    expect(dataSummary(db, "2026-12-20").reconnectSkips).toBe(1);
    expect(dataSummary(db, "2026-12-27").reconnectSkips).toBe(0);
  });

  test("recordBackup sets lastBackupAt; works inside a transaction", () => {
    const { db } = freshDb();
    recordBackup(db, T1);
    expect(getLastBackup(db)).toBe("2026-12-20T15:30:00.000Z");
    const later = new Date("2026-12-21T09:00:00Z");
    db.transaction(() => recordBackup(db, later));
    expect(dataSummary(db, "2026-12-20").lastBackupAt).toBe(later.toISOString());
  });

  test("formatBytes", () => {
    expect(formatBytes(0)).toBe("0 bytes");
    expect(formatBytes(1)).toBe("1 byte");
    expect(formatBytes(512)).toBe("512 bytes");
    expect(formatBytes(999)).toBe("999 bytes");
    expect(formatBytes(1234)).toBe("1.2 kB");
    expect(formatBytes(118784)).toBe("119 kB");
    expect(formatBytes(1_200_000)).toBe("1.2 MB");
    expect(formatBytes(3_400_000_000)).toBe("3.4 GB");
    expect(formatBytes(999_999)).toBe("1.0 MB");
  });
});
