import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openExport } from "../src/core/bun";
import {
  addBusinessDays,
  addTarget,
  type ContactDetail,
  cleanDay,
  clearOutreach,
  draftMessage,
  getOutreach,
  getPitch,
  importExport,
  listOutreach,
  localDay,
  MAX_PITCH_CHARS,
  RolodexError,
  type SqlDatabase,
  setOutreach,
  setPitch,
  setSearchRole,
  show,
} from "../src/core/index";
import { cleanup, FIXTURE_DATE, FIXTURE_DIR, freshDb } from "./helpers";

const T1 = new Date("2026-12-16T12:00:00Z");
const T2 = new Date("2026-12-17T12:00:00Z");
const T3 = new Date("2026-12-18T12:00:00Z");

let db: SqlDatabase;
beforeEach(async () => {
  db = freshDb().db;
  importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }), T1);
});
afterEach(cleanup);

const idOf = (name: string) => (show(db, name) as ContactDetail).id;

function codeOf(fn: () => unknown): { code: string; message: string } {
  try {
    fn();
  } catch (e) {
    if (e instanceof RolodexError) return { code: e.code, message: e.message };
    throw e;
  }
  return { code: "ok", message: "" };
}

describe("days", () => {
  test("business days skip weekends", () => {
    expect(addBusinessDays("2026-12-21", 5)).toBe("2026-12-28"); // Monday
    expect(addBusinessDays("2026-12-18", 5)).toBe("2026-12-25"); // Friday
    expect(addBusinessDays("2026-12-19", 5)).toBe("2026-12-25"); // Saturday
    expect(addBusinessDays("2026-12-31", 5)).toBe("2027-01-07"); // Thursday, over the new year
    expect(addBusinessDays("2026-12-28", -5)).toBe("2026-12-21");
    expect(addBusinessDays("2026-12-21", -1)).toBe("2026-12-18");
  });

  test("cleanDay accepts only real YYYY-MM-DD days", () => {
    expect(cleanDay(" 2026-12-21 ")).toBe("2026-12-21");
    expect(cleanDay("2028-02-29")).toBe("2028-02-29");
    for (const bad of [
      "2026-02-30",
      "2026-2-3",
      "21/12/2026",
      "２０２６-12-21",
      "2026-12-21T00:00",
      "",
      "0000-01-01",
    ]) {
      expect(codeOf(() => cleanDay(bad)).code).toBe("BAD_DATE");
    }
  });

  test("localDay uses the local calendar day", () => {
    expect(localDay(new Date(2026, 11, 3, 23, 59))).toBe("2026-12-03");
    expect(localDay(new Date(2027, 0, 1, 0, 0))).toBe("2027-01-01");
  });
});

describe("outreach records", () => {
  test("contacted sets a follow-up; a reply clears it; given dates win", () => {
    const ada = idOf("Ada Example");
    const o = setOutreach(db, ada, { stage: "contacted" }, T1, "2026-12-21");
    expect(o).toMatchObject({
      stage: "contacted",
      company: "Acme, Inc.",
      startedOn: "2026-12-21",
      stageOn: "2026-12-21",
      followUpOn: "2026-12-28",
      updatedAt: T1.toISOString(),
    });
    expect(setOutreach(db, ada, { stage: "replied" }, T2, "2026-12-22").followUpOn).toBeNull();
    const given = setOutreach(
      db,
      ada,
      { stage: "meeting", on: "2026-12-23", followUpOn: "2027-01-04" },
      T3,
      "2026-12-22",
    );
    expect(given).toMatchObject({ stageOn: "2026-12-23", followUpOn: "2027-01-04" });
    // A follow-up alone only moves the date, and null clears it.
    expect(setOutreach(db, ada, { followUpOn: "2027-01-05" }, T3, "2026-12-22").followUpOn).toBe(
      "2027-01-05",
    );
    expect(setOutreach(db, ada, { followUpOn: null }, T3, "2026-12-22").followUpOn).toBeNull();
    const ben = idOf("Ben Sample");
    expect(
      setOutreach(db, ben, { stage: "contacted", followUpOn: "2027-02-01" }, T1, "2026-12-21")
        .followUpOn,
    ).toBe("2027-02-01");
    expect(
      setOutreach(db, ben, { stage: "contacted", on: "2026-12-19" }, T1, "2026-12-21").followUpOn,
    ).toBe("2027-02-01");
  });

  test("every stage change is an event; the same stage again is not", () => {
    const ada = idOf("Ada Example");
    setOutreach(db, ada, { stage: "contacted", on: "2026-12-01" }, T1, "2026-12-21");
    const same = setOutreach(db, ada, { stage: "contacted" }, T2, "2026-12-21");
    expect(same.updatedAt).toBe(T1.toISOString());
    setOutreach(db, ada, { stage: "replied", on: "2026-12-03" }, T2, "2026-12-21");
    setOutreach(db, ada, { stage: "contacted", on: "2026-12-10" }, T2, "2026-12-21");
    expect(getOutreach(db, ada)?.events).toEqual([
      { stage: "contacted", on: "2026-12-01" },
      { stage: "replied", on: "2026-12-03" },
      { stage: "contacted", on: "2026-12-10" },
    ]);
    expect(getOutreach(db, ada)?.startedOn).toBe("2026-12-01");
  });

  test("closed clears the follow-up; clearOutreach removes record and events", () => {
    const ada = idOf("Ada Example");
    setOutreach(db, ada, { stage: "contacted" }, T1, "2026-12-21");
    const closed = setOutreach(
      db,
      ada,
      { stage: "closed", followUpOn: "2027-01-10" },
      T2,
      "2026-12-22",
    );
    expect(closed.followUpOn).toBeNull();
    expect(setOutreach(db, ada, { followUpOn: "2027-01-10" }, T2, "2026-12-22").followUpOn).toBe(
      null,
    );
    expect(clearOutreach(db, ada)).toBe(true);
    expect(getOutreach(db, ada)).toBeNull();
    expect(db.all("SELECT * FROM outreach_events")).toEqual([]);
    expect(clearOutreach(db, ada)).toBe(false);
  });

  test("company defaults to the current company and stays as set", () => {
    const ada = idOf("Ada Example");
    const gail = idOf("Gail Mock");
    expect(setOutreach(db, gail, { stage: "contacted" }, T1, "2026-12-21").company).toBeNull();
    setOutreach(db, ada, { stage: "contacted", company: "  Hooli   Inc " }, T1, "2026-12-21");
    expect(getOutreach(db, ada)?.company).toBe("Hooli Inc");
    setOutreach(db, ada, { stage: "replied" }, T2, "2026-12-21");
    expect(getOutreach(db, ada)?.company).toBe("Hooli Inc");
    setOutreach(db, ada, { company: "" }, T2, "2026-12-21");
    expect(getOutreach(db, ada)?.company).toBeNull();
  });

  test("errors: BAD_STAGE, BAD_DATE, NO_OUTREACH, CONTACT_NOT_FOUND, without quoting input", () => {
    const ada = idOf("Ada Example");
    const secret = "<script>secret</script>";
    const stage = codeOf(() => setOutreach(db, ada, { stage: secret }, T1, "2026-12-21"));
    expect(stage.code).toBe("BAD_STAGE");
    expect(stage.message).toContain("contacted, replied, meeting, referral, applied, closed");
    expect(stage.message).not.toContain("secret");
    const date = codeOf(() =>
      setOutreach(db, ada, { stage: "contacted", on: secret }, T1, "2026-12-21"),
    );
    expect(date.code).toBe("BAD_DATE");
    expect(date.message).not.toContain("secret");
    expect(codeOf(() => setOutreach(db, ada, { followUpOn: "2027-01-01" }, T1)).code).toBe(
      "NO_OUTREACH",
    );
    expect(codeOf(() => setOutreach(db, 9999, { stage: "contacted" }, T1)).code).toBe(
      "CONTACT_NOT_FOUND",
    );
    expect(getOutreach(db, ada)).toBeNull();
  });
});

describe("the outreach list", () => {
  test("listOutreach: due first, counts by stage, today decides due", () => {
    const [ada, ben, chloe, dan] = [
      "Ada Example",
      "Ben Sample",
      "Chloé Exemplo",
      "Dan Placeholder",
    ].map(idOf) as [number, number, number, number];
    setOutreach(db, ada, { stage: "contacted", on: "2026-12-14" }, T1); // follow up 12-21
    setOutreach(db, ben, { stage: "contacted", on: "2026-12-11" }, T1); // follow up 12-18
    setOutreach(db, chloe, { stage: "meeting", on: "2026-12-15" }, T1);
    setOutreach(db, dan, { stage: "contacted", on: "2026-12-21" }, T1); // 12-28
    const list = listOutreach(db, { today: "2026-12-21" });
    expect(list.total).toBe(4);
    expect(list.due).toBe(2);
    expect(list.byStage).toEqual({
      contacted: 3,
      replied: 0,
      meeting: 1,
      referral: 0,
      applied: 0,
      closed: 0,
    });
    expect(list.people.map((p) => [p.name, p.due])).toEqual([
      ["Ben Sample", true],
      ["Ada Example", true],
      ["Dan Placeholder", false],
      ["Chloé Exemplo", false],
    ]);
    expect(listOutreach(db, { today: "2026-12-20" }).due).toBe(1);
    expect(listOutreach(db, { today: "2026-12-21", dueOnly: true }).people).toHaveLength(2);
    expect(listOutreach(db, { today: "2026-12-21", limit: 1 }).people).toHaveLength(1);
  });
});

describe("pitch and drafts", () => {
  test("pitch: cleaned, PITCH_TOO_LONG, blank clears", () => {
    expect(getPitch(db)).toBeNull();
    expect(setPitch(db, "  I build   things.\n\tWell. ")).toBe("I build things. Well.");
    expect(getPitch(db)).toBe("I build things. Well.");
    expect(codeOf(() => setPitch(db, "x".repeat(MAX_PITCH_CHARS + 1))).code).toBe("PITCH_TOO_LONG");
    expect(getPitch(db)).toBe("I build things. Well.");
    expect(setPitch(db, "   ")).toBeNull();
    expect(getPitch(db)).toBeNull();
  });

  test("draft: full text with pitch, the target role and company; placeholders and missing when absent; a/an", () => {
    const ada = idOf("Ada Example");
    const gail = idOf("Gail Mock");
    expect(draftMessage(db, gail)).toEqual({
      message:
        "Hi Gail,\n\nI'm looking for a [the role you're after] role, and [the company] is high on my list. [a sentence about you]\n\nWould you be open to a short call, or to passing the note below to the right person? Thank you either way.\n\n[a sentence about you] I'm interested in [the role you're after] roles at [the company].",
      blurb:
        "[a sentence about you] I'm interested in [the role you're after] roles at [the company].",
      missing: ["pitch", "role", "company"],
    });
    setPitch(db, "I lead platform teams.");
    setSearchRole(db, "Product Manager");
    addTarget(db, "Acme", T1, { role: "Engineering Manager" });
    const d = draftMessage(db, ada);
    expect(d?.missing).toEqual([]);
    expect(d?.message).toBe(
      "Hi Ada,\n\nI'm looking for an Engineering Manager role, and Acme, Inc. is high on my list. I lead platform teams.\n\nWould you be open to a short call, or to passing the note below to the right person? Thank you either way.\n\nI lead platform teams. I'm interested in Engineering Manager roles at Acme, Inc.",
    );
    // The outreach company wins over the current one; no target there, so the search role.
    setOutreach(db, ada, { stage: "contacted", company: "Hooli" }, T1, "2026-12-21");
    expect(draftMessage(db, ada)?.blurb).toBe(
      "I lead platform teams. I'm interested in Product Manager roles at Hooli.",
    );
    expect(draftMessage(db, 9999)).toBeNull();
  });

  test("draft never stored: no table or meta row holds message text", () => {
    setPitch(db, "I lead platform teams.");
    const ada = idOf("Ada Example");
    setOutreach(db, ada, { stage: "contacted" }, T1, "2026-12-21");
    draftMessage(db, ada);
    const tables = db
      .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((r) => r.name);
    for (const t of tables) {
      const text = JSON.stringify(db.all(`SELECT * FROM ${t}`));
      expect(text).not.toContain("short call");
      expect(text).not.toContain("interested in");
    }
  });
});
