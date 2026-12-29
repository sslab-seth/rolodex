import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openExport } from "../src/core/bun";
import {
  addApplication,
  addPerson,
  applicationReport,
  applicationsFor,
  type ContactDetail,
  createBackup,
  dataSummary,
  deletePerson,
  getApplication,
  importExport,
  linkPerson,
  listApplications,
  MAX_APPLICATION_PEOPLE,
  mergePeople,
  personRecord,
  RolodexError,
  removeApplication,
  restoreBackup,
  type SqlDatabase,
  setApplication,
  setOutreach,
  show,
  unlinkPerson,
} from "../src/core/index";
import { cleanup, FIXTURE_DATE, FIXTURE_DIR, freshDb } from "./helpers";

const T1 = new Date("2026-12-16T12:00:00Z");
const T2 = new Date("2026-12-17T12:00:00Z");
const T3 = new Date("2026-12-18T12:00:00Z");
const DAY = "2026-12-16";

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

const add = (input: Parameters<typeof addApplication>[1], now = T1) =>
  addApplication(db, input, now, DAY);

describe("recording an application", () => {
  test("starts at applied, logged on the day applied", () => {
    const a = add({
      company: "  Acme   Corp ",
      jobTitle: "Data Engineer",
      appliedOn: "2026-12-10",
    });
    expect(a).toMatchObject({
      company: "Acme Corp",
      jobTitle: "Data Engineer",
      appliedOn: "2026-12-10",
      channel: "direct",
      stage: "applied",
      stageOn: "2026-12-10",
      createdAt: T1.toISOString(),
      updatedAt: T1.toISOString(),
      people: [],
    });
    expect(a.events).toEqual([{ stage: "applied", on: "2026-12-10" }]);
    expect(add({ company: "Beta" }).appliedOn).toBe(DAY);
  });

  test("checks its values by code", () => {
    expect(codeOf(() => add({ company: "  " })).code).toBe("COMPANY_REQUIRED");
    expect(codeOf(() => add({ company: "Acme", appliedOn: "2026-13-01" })).code).toBe("BAD_DATE");
    expect(codeOf(() => add({ company: "Acme", channel: "carrier pigeon" })).code).toBe(
      "BAD_CHANNEL",
    );
    const ada = idOf("Ada Example");
    expect(
      codeOf(() => add({ company: "Acme", people: [{ contactId: ada, part: "boss" }] })).code,
    ).toBe("BAD_PART");
    expect(
      codeOf(() => add({ company: "Acme", people: [{ contactId: 999_999, part: "contact" }] }))
        .code,
    ).toBe("CONTACT_NOT_FOUND");
    expect(db.all("SELECT * FROM applications")).toEqual([]);
  });

  test("errors never name the company or a person", () => {
    const a = add({ company: "Zyzzyva Labs" });
    for (const fn of [
      () => setApplication(db, a.id, { stage: "Zyzzyva" }),
      () => setApplication(db, 999_999, { stage: "interview" }),
      () => add({ company: "Zyzzyva Labs", channel: "Ada Example" }),
    ]) {
      const { message } = codeOf(fn);
      expect(message).not.toContain("Zyzzyva");
      expect(message).not.toContain("Ada");
    }
  });

  test("the channel comes from the people unless given", () => {
    const ada = idOf("Ada Example");
    const ben = idOf("Ben Sample");
    const both = [
      { contactId: ada, part: "recruiter" },
      { contactId: ben, part: "referrer" },
    ];
    expect(add({ company: "A", people: both }).channel).toBe("referral");
    expect(add({ company: "B", people: [{ contactId: ada, part: "recruiter" }] }).channel).toBe(
      "recruiter",
    );
    expect(add({ company: "C", people: [{ contactId: ada, part: "contact" }] }).channel).toBe(
      "network",
    );
    expect(add({ company: "D" }).channel).toBe("direct");
    expect(add({ company: "E", people: both, channel: "Direct" }).channel).toBe("direct");
    // Linking later doesn't change it.
    const d = add({ company: "F" });
    expect(linkPerson(db, d.id, ben, "referrer").channel).toBe("direct");
  });
});

describe("changing an application", () => {
  test("a new stage is an event; the same stage changes nothing", () => {
    const a = add({ company: "Acme", appliedOn: "2026-12-01" });
    const b = setApplication(db, a.id, { stage: "interview", on: "2026-12-10" }, T2, DAY);
    expect(b).toMatchObject({
      stage: "interview",
      stageOn: "2026-12-10",
      updatedAt: T2.toISOString(),
    });
    const c = setApplication(db, a.id, { stage: "interview" }, T3, DAY);
    expect(c.updatedAt).toBe(T2.toISOString());
    expect(c.events).toEqual([
      { stage: "applied", on: "2026-12-01" },
      { stage: "interview", on: "2026-12-10" },
    ]);
    expect(setApplication(db, a.id, { stage: "No reply" }, T3, DAY)).toMatchObject({
      stage: "no_reply",
      stageOn: DAY,
    });
  });

  test("channel and job title change without an event", () => {
    const a = add({ company: "Acme", jobTitle: "Analyst" });
    const b = setApplication(db, a.id, { channel: "recruiter", jobTitle: " " }, T2, DAY);
    expect(b).toMatchObject({ channel: "recruiter", jobTitle: null });
    expect(b.events).toHaveLength(1);
    expect(codeOf(() => setApplication(db, a.id, { stage: "hired" })).code).toBe(
      "BAD_APPLICATION_STAGE",
    );
    expect(codeOf(() => setApplication(db, 999_999, { stage: "offer" })).code).toBe(
      "NO_APPLICATION",
    );
  });

  test("people: linked once per part, unlinked by part or entirely", () => {
    const ada = idOf("Ada Example");
    const a = add({ company: "Acme" });
    linkPerson(db, a.id, ada, "contact", T2);
    linkPerson(db, a.id, ada, "contact", T3);
    const b = linkPerson(db, a.id, ada, "referrer", T3);
    expect(b.people.map((p) => p.part)).toEqual(["referrer", "contact"]);
    expect(unlinkPerson(db, a.id, ada, "referrer").people.map((p) => p.part)).toEqual(["contact"]);
    expect(unlinkPerson(db, a.id, ada).people).toEqual([]);
    expect(codeOf(() => linkPerson(db, 999_999, ada, "contact")).code).toBe("NO_APPLICATION");
  });

  test("each person shows where outreach with them stands", () => {
    const ada = idOf("Ada Example");
    setOutreach(db, ada, { stage: "replied", on: "2026-12-12" }, T1, DAY);
    const a = add({ company: "Acme", people: [{ contactId: ada, part: "contact" }] });
    expect(a.people[0]).toMatchObject({
      id: ada,
      name: "Ada Example",
      part: "contact",
      outreach: { stage: "replied", stageOn: "2026-12-12" },
    });
  });

  test(`at most ${MAX_APPLICATION_PEOPLE} people`, () => {
    const a = add({ company: "Acme" });
    const ids = Array.from({ length: MAX_APPLICATION_PEOPLE + 1 }, (_, i) =>
      addPerson(db, { first: "Person", last: `N${i}` }, T1),
    );
    for (const id of ids.slice(0, MAX_APPLICATION_PEOPLE)) linkPerson(db, a.id, id, "contact");
    const extra = ids[MAX_APPLICATION_PEOPLE] as number;
    expect(codeOf(() => linkPerson(db, a.id, extra, "contact")).code).toBe("TOO_MANY_PEOPLE");
    expect(getApplication(db, a.id)?.people).toHaveLength(MAX_APPLICATION_PEOPLE);
  });

  test("remove takes its history and links with it", () => {
    const a = add({
      company: "Acme",
      people: [{ contactId: idOf("Ada Example"), part: "contact" }],
    });
    setApplication(db, a.id, { stage: "interview" }, T2, DAY);
    expect(removeApplication(db, a.id)).toBe(true);
    expect(removeApplication(db, a.id)).toBe(false);
    for (const t of ["applications", "application_events", "application_people"]) {
      expect(db.all(`SELECT * FROM ${t}`)).toEqual([]);
    }
  });
});

describe("lists and the report", () => {
  test("open ones first, then the latest stage change", () => {
    const old = add({ company: "Old", appliedOn: "2026-11-01" });
    const recent = add({ company: "Recent", appliedOn: "2026-12-10" });
    const closed = add({ company: "Closed", appliedOn: "2026-12-12" });
    setApplication(db, closed.id, { stage: "rejected", on: "2026-12-15" }, T2, DAY);
    const list = listApplications(db);
    expect(list.total).toBe(3);
    expect(list.open).toBe(2);
    expect(list.applications.map((a) => a.id)).toEqual([recent.id, old.id, closed.id]);
    expect(listApplications(db, { open: true }).applications.map((a) => a.id)).toEqual([
      recent.id,
      old.id,
    ]);
    expect(listApplications(db, { limit: 1 }).applications).toHaveLength(1);
  });

  test("the report counts what each application reached", () => {
    const ben = idOf("Ben Sample");
    const ref = add({ company: "A", people: [{ contactId: ben, part: "referrer" }] });
    setApplication(db, ref.id, { stage: "interview" }, T2, DAY);
    setApplication(db, ref.id, { stage: "rejected" }, T3, DAY);
    const ref2 = add({ company: "B", people: [{ contactId: ben, part: "referrer" }] });
    setApplication(db, ref2.id, { stage: "offer" }, T2, DAY);
    const cold = add({ company: "C" });
    setApplication(db, cold.id, { stage: "no_reply" }, T2, DAY);
    add({ company: "D" });
    expect(applicationReport(db)).toEqual([
      { channel: "referral", applications: 2, screening: 2, interview: 2, offer: 1 },
      { channel: "direct", applications: 2, screening: 0, interview: 0, offer: 0 },
    ]);
  });

  test("a person's applications, and the data summary", () => {
    const ada = idOf("Ada Example");
    const a = add({ company: "A", people: [{ contactId: ada, part: "recruiter" }] });
    add({ company: "B" });
    expect(applicationsFor(db, ada).map((r) => r.id)).toEqual([a.id]);
    expect(dataSummary(db, "2026-12-20").applications).toBe(2);
  });
});

describe("people", () => {
  test("deleting a person removes their links and keeps the application", () => {
    const ada = idOf("Ada Example");
    const a = add({ company: "Acme", people: [{ contactId: ada, part: "referrer" }] });
    deletePerson(db, ada, T2);
    expect(getApplication(db, a.id)).toMatchObject({
      company: "Acme",
      channel: "referral",
      people: [],
    });
  });

  test("merging keeps one link where both people had the same one", () => {
    const ada = idOf("Ada Example");
    const copy = addPerson(db, { first: "Ada", last: "Example" }, T1);
    const a = add({
      company: "Acme",
      people: [
        { contactId: ada, part: "contact" },
        { contactId: copy, part: "contact" },
        { contactId: copy, part: "referrer" },
      ],
    });
    const { keptId } = mergePeople(db, ada, copy, T2);
    expect(getApplication(db, a.id)?.people.map((p) => [p.id, p.part])).toEqual([
      [keptId, "referrer"],
      [keptId, "contact"],
    ]);
  });

  test("the one-person record lists their applications and parts", () => {
    const ada = idOf("Ada Example");
    add({ company: "Acme", jobTitle: "Analyst", people: [{ contactId: ada, part: "referrer" }] });
    const r = personRecord(db, ada, T2);
    expect(r?.applications).toEqual([
      {
        id: expect.any(Number),
        company: "Acme",
        jobTitle: "Analyst",
        appliedOn: DAY,
        channel: "referral",
        stage: "applied",
        stageOn: DAY,
        parts: ["referrer"],
      },
    ]);
  });
});

describe("backup", () => {
  test("round trip, newer wins, events and people are added", () => {
    const ada = idOf("Ada Example");
    const a = add({
      company: "Acme",
      jobTitle: "Analyst",
      people: [{ contactId: ada, part: "referrer" }],
    });
    setApplication(db, a.id, { stage: "interview", on: "2026-12-17" }, T2, DAY);
    const text = JSON.stringify(createBackup(db, T3));

    // Into a fresh database: written as is.
    const other = freshDb().db;
    expect(restoreBackup(other, text, T3)).toMatchObject({
      applicationsRestored: 1,
      applicationsKept: 0,
      reconnectSkipsRestored: 0,
      lastInTouchRestored: 0,
      notFound: ["linkedin.com/in/test-ada"],
    });
    expect(listApplications(other).applications[0]).toMatchObject({
      company: "Acme",
      stage: "interview",
      people: [],
    });

    // Here, with a newer change: kept, but a missing stage from the file is added.
    removeApplication(db, a.id);
    const b = add({ company: "Acme", jobTitle: "Analyst", people: [] }, T1);
    setApplication(db, b.id, { stage: "rejected", on: "2026-12-18" }, T3, DAY);
    expect(restoreBackup(db, text, T3)).toMatchObject({
      applicationsRestored: 0,
      applicationsKept: 1,
      reconnectSkipsRestored: 0,
      lastInTouchRestored: 0,
    });
    const after = getApplication(db, b.id);
    expect(after?.stage).toBe("rejected");
    expect(after?.events.map((e) => e.stage)).toEqual(["applied", "interview", "rejected"]);
    expect(after?.people.map((p) => [p.id, p.part])).toEqual([[ada, "referrer"]]);

    // Restoring again changes nothing more.
    restoreBackup(db, text, T3);
    expect(db.all("SELECT * FROM applications")).toHaveLength(1);
  });

  test("checks every field of an application", () => {
    add({ company: "Acme" });
    const file = createBackup(db, T2);
    for (const bad of [
      { channel: "fax" },
      { stage: "hired" },
      { appliedOn: "yesterday" },
      { company: "" },
      { updatedAt: "2026-12-17" },
      { people: [{ profileKey: "nope", part: "contact" }] },
      { people: [{ profileKey: "linkedin.com/in/test-ada", part: "boss" }] },
      { events: [{ stage: "applied", on: "2026-02-30" }] },
    ]) {
      const edited = { ...file, applications: [{ ...file.applications[0], ...bad }] };
      expect(codeOf(() => restoreBackup(db, JSON.stringify(edited), T3)).code).toBe("BACKUP_ERROR");
    }
  });
});
