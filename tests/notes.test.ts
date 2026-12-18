import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openExport } from "../src/core/bun";
import {
  type ContactDetail,
  estimateStrength,
  getNote,
  importExport,
  type SqlDatabase,
  setNote,
  show,
  showById,
  UsageError,
} from "../src/core/index";
import { cleanup, count, FIXTURE_DATE, FIXTURE_DIR, freshDb } from "./helpers";

const NOW = new Date("2026-12-17T12:00:00Z");
const LATER = new Date("2026-12-18T12:00:00Z");
let db: SqlDatabase;
let ada: number;

beforeEach(async () => {
  db = freshDb().db;
  importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }), NOW);
  ada = (show(db, "Ada Example") as ContactDetail).id;
});
afterEach(cleanup);

describe("setNote", () => {
  test("sets strength and note separately, keeping the other", () => {
    setNote(db, ada, { strength: 4 }, NOW);
    setNote(db, ada, { note: "  Met at a meetup\r\nLikes tea  " }, LATER);
    expect({ ...getNote(db, ada) }).toEqual({
      strength: 4,
      note: "Met at a meetup\nLikes tea",
      updatedAt: LATER.toISOString(),
    });
    setNote(db, ada, { strength: null }, LATER);
    expect(getNote(db, ada)?.note).toBe("Met at a meetup\nLikes tea");
  });

  test("clearing both removes the row", () => {
    setNote(db, ada, { strength: 2, note: "x" }, NOW);
    expect(setNote(db, ada, { strength: null, note: "   " }, NOW)).toBeNull();
    expect(count(db, "SELECT COUNT(*) AS n FROM contact_notes")).toBe(0);
    expect(setNote(db, ada, { strength: null }, NOW)).toBeNull();
  });

  test("saving the same values keeps the date", () => {
    setNote(db, ada, { strength: 2, note: "x" }, NOW);
    setNote(db, ada, { strength: 2, note: "x " }, LATER);
    expect(getNote(db, ada)?.updatedAt).toBe(NOW.toISOString());
  });

  test("refuses strengths outside 1 to 5, in code and in the database", () => {
    for (const strength of [0, 6, 2.5, Number.NaN]) {
      expect(() => setNote(db, ada, { strength }, NOW)).toThrow(UsageError);
    }
    expect(() =>
      db.run("INSERT INTO contact_notes VALUES ($id, 6, NULL, 'x')", { id: ada }),
    ).toThrow();
  });

  test("takes 5,000 characters, and refuses more without changing anything", () => {
    setNote(db, ada, { note: "a".repeat(5000) }, NOW);
    expect(() => setNote(db, ada, { note: "b".repeat(5001) }, NOW)).toThrow(
      expect.objectContaining({ code: "NOTE_TOO_LONG" }),
    );
    expect(getNote(db, ada)?.note).toBe("a".repeat(5000));
  });

  test("drops terminal control codes and keeps HTML as text", () => {
    setNote(db, ada, { note: "\u001b[31m<b>hi</b>\u0007\tthere" }, NOW);
    expect(getNote(db, ada)?.note).toBe("[31m<b>hi</b>\tthere");
  });

  test("unknown contact", () => {
    expect(() => setNote(db, 999_999, { strength: 1 }, NOW)).toThrow(
      expect.objectContaining({ code: "CONTACT_NOT_FOUND" }),
    );
  });

  test("a note survives importing a thinner export", async () => {
    setNote(db, ada, { strength: 5, note: "keep" }, NOW);
    const thin = await openExport(FIXTURE_DIR, { exportDate: "2026-12-21" });
    const csv = new TextDecoder()
      .decode(thin.files.get("Connections.csv"))
      .replace(/ada@example\.com,"?Acme, Inc\."?,Staff Engineer/, ",,");
    expect(csv).not.toContain("ada@example.com");
    thin.files.set("Connections.csv", new TextEncoder().encode(csv));
    expect(importExport(db, { ...thin, sha256: "thin" }, LATER).status).toBe("imported");
    expect(showById(db, ada)).toMatchObject({
      strength: 5,
      note: "keep",
      current: { company: "Acme, Inc." },
    });
  });
});

describe("estimateStrength", () => {
  const est = (interactions: number, bothWays: boolean, last: string | null) =>
    estimateStrength({ interactions, bothWays, last }, NOW);

  test("1 with nothing, up to 4", () => {
    expect(est(0, false, null)).toBe(1);
    expect(est(1, false, "2020-01-01")).toBe(2);
    expect(est(9, true, "2020-01-01")).toBe(3);
    expect(est(1, false, "2026-12-01T10:00:00Z")).toBe(3);
    expect(est(500, true, "2026-12-01")).toBe(4);
  });

  test("twelve months is inclusive, for dates and timestamps", () => {
    expect(est(1, false, "2025-12-17")).toBe(3);
    expect(est(1, false, "2025-12-17T00:00:00Z")).toBe(3);
    expect(est(1, false, "2025-12-16T23:59:59Z")).toBe(2);
  });

  test("show reports the estimate beside the user's own strength", () => {
    const before = showById(db, ada, { now: NOW });
    expect(before).toMatchObject({ strength: null, estimate: 4, note: null });
    setNote(db, ada, { strength: 1, note: "n" }, NOW);
    expect(show(db, "Ada Example", { now: NOW })).toMatchObject({
      strength: 1,
      estimate: 4,
      note: "n",
    });
  });
});
