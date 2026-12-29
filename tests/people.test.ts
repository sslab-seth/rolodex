import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openExport } from "../src/core/bun";
import {
  addPerson,
  addTarget,
  CONTACT_TABLES,
  type ContactDetail,
  type ContactMatch,
  countByName,
  deletePerson,
  dismissMerge,
  editPerson,
  fillInList,
  getNote,
  getOutreach,
  getReconnectSkip,
  getRole,
  importExport,
  isAddedByYou,
  isDeletedLink,
  listTargets,
  mergePeople,
  mergeSuggestions,
  nameKey,
  PersonExistsError,
  personRecord,
  previewMerge,
  RolodexError,
  type SqlDatabase,
  setNote,
  setOutreach,
  setRole,
  show,
  showById,
  skipReconnect,
  stats,
  UsageError,
  undeletePerson,
  where,
  whoAt,
} from "../src/core/index";
import { cleanup, count, FIXTURE_DATE, FIXTURE_DIR, freshDb } from "./helpers";

const T1 = new Date("2026-12-16T12:00:00Z");
const T2 = new Date("2026-12-17T12:00:00Z");
const T3 = new Date("2026-12-18T12:00:00Z");

let db: SqlDatabase;
let imports = 0;

/** Import the basic fixture; each call counts as a new export, so it is never a duplicate. */
async function importFixture(target: SqlDatabase = db, at = T1) {
  imports++;
  const src = await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE });
  return importExport(target, { ...src, sha256: `test-${imports}` }, at);
}
const idOf = (name: string) => (show(db, name) as ContactDetail).id;
const detail = (id: number) => showById(db, id) as ContactDetail;
const thrown = (fn: () => unknown): RolodexError => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(RolodexError);
    return e as RolodexError;
  }
  throw new Error("expected an error");
};

beforeEach(async () => {
  db = freshDb().db;
  await importFixture();
});
afterEach(cleanup);

describe("add and edit", () => {
  test("adds a person with a company, title, link and how you know them", () => {
    const id = addPerson(
      db,
      {
        first: " Zoë ",
        last: "Ñandú",
        profileUrl: "https://www.linkedin.com/in/test-zoe/",
        howKnown: "Met at a\nmeetup",
        company: "Hooli",
        title: "Recruiter",
      },
      T2,
    );
    const p = detail(id);
    expect(p).toMatchObject({
      name: "Zoë Ñandú",
      profileUrl: "linkedin.com/in/test-zoe",
      isConnection: false,
      addedByYou: true,
      addedAt: T2.toISOString(),
      howKnown: "Met at a meetup",
      nameByYou: false,
      current: { company: "Hooli", title: "Recruiter" },
      email: null,
    });
    expect(isAddedByYou(db, id)).toBe(true);
    expect(isAddedByYou(db, idOf("Ada Example"))).toBe(false);
    const key = db.get<{ k: string }>("SELECT profile_key AS k FROM contacts WHERE id = $id", {
      id,
    })?.k;
    expect(key).toMatch(/^person:[0-9a-f]{16}$/);
    // A name alone is enough.
    expect(detail(addPerson(db, { first: "Solo", last: "" })).name).toBe("Solo");
  });

  test("a link already in rolodex is refused with PERSON_EXISTS and the id", () => {
    const ada = idOf("Ada Example");
    const e = thrown(() =>
      addPerson(db, { first: "Ada", last: "Other", profileUrl: "linkedin.com/in/TEST-ADA" }),
    );
    expect(e).toBeInstanceOf(PersonExistsError);
    expect(e.code).toBe("PERSON_EXISTS");
    expect((e as PersonExistsError).contactId).toBe(ada);
    expect(e.message).not.toContain("Ada");
    expect(e.message).not.toContain("test-ada");
    // A hand-added person's link is found too.
    const zoe = addPerson(db, { first: "Zoë", last: "N", profileUrl: "linkedin.com/in/test-zoe" });
    expect(
      (
        thrown(() =>
          addPerson(db, { first: "Z", last: "", profileUrl: "linkedin.com/in/test-zoe" }),
        ) as PersonExistsError
      ).contactId,
    ).toBe(zoe);
    expect(count(db, "SELECT COUNT(*) AS n FROM contacts WHERE added_at IS NOT NULL")).toBe(1);
  });

  test("a link that isn't a LinkedIn profile is refused", () => {
    for (const profileUrl of ["https://example.com/in/x", "linkedin.com/company/acme", "x"]) {
      const e = thrown(() => addPerson(db, { first: "A", last: "B", profileUrl }));
      expect(e).toBeInstanceOf(UsageError);
      expect(e.message).toBe("that isn't a LinkedIn profile link");
    }
    expect(count(db, "SELECT COUNT(*) AS n FROM contacts WHERE added_at IS NOT NULL")).toBe(0);
  });

  test("names: both blank refused, too long refused, control characters dropped, non-ASCII kept", () => {
    expect(thrown(() => addPerson(db, { first: "  ", last: "\t" })).message).toBe(
      "a name is needed",
    );
    expect(thrown(() => addPerson(db, { first: "x".repeat(101), last: "" })).message).toBe(
      "a name is too long",
    );
    const id = addPerson(db, { first: "Jo\u0007\u001b[31m", last: "Ōtsuka-Łukasz 李" });
    expect(detail(id).name).toBe("Jo[31m Ōtsuka-Łukasz 李");
    expect(thrown(() => editPerson(db, id, { first: "", last: "" })).message).toBe(
      "a name is needed",
    );
  });

  test("a fixed name survives a later import; an unfixed one updates", async () => {
    const ada = idOf("Ada Example");
    const ben = idOf("Ben Sample");
    editPerson(db, ada, { first: "Adelaide" }, T2);
    expect(detail(ada)).toMatchObject({ name: "Adelaide Example", nameByYou: true });
    // Same values: no write, the date stays.
    editPerson(db, ada, { first: "Adelaide", last: "Example" }, T3);
    expect(
      db.get<{ at: string }>("SELECT name_by_you_at AS at FROM contacts WHERE id = $id", {
        id: ada,
      })?.at,
    ).toBe(T2.toISOString());
    db.run("UPDATE contacts SET first_name = 'Benjamin' WHERE id = $id", { id: ben });
    await importFixture(db, T3);
    expect(detail(ada).name).toBe("Adelaide Example");
    expect(detail(ben).name).toBe("Ben Sample");
  });

  test("only hand-added people can have link or how-you-know changed", () => {
    const ada = idOf("Ada Example");
    for (const change of [
      { profileUrl: "linkedin.com/in/x" },
      { howKnown: "work" },
      { howKnown: null },
    ]) {
      expect(thrown(() => editPerson(db, ada, change)).message).toBe(
        "only people you added can have that changed",
      );
    }
    const id = addPerson(db, { first: "Zoë", last: "N" }, T1);
    editPerson(db, id, { profileUrl: "https://www.linkedin.com/in/test-zoe", howKnown: "a talk" });
    expect(detail(id)).toMatchObject({
      profileUrl: "linkedin.com/in/test-zoe",
      howKnown: "a talk",
    });
    const e = thrown(() => editPerson(db, id, { profileUrl: "linkedin.com/in/test-ben" }));
    expect((e as PersonExistsError).contactId).toBe(idOf("Ben Sample"));
    editPerson(db, id, { profileUrl: null, howKnown: "" });
    expect(detail(id)).toMatchObject({ profileUrl: null, howKnown: null });
    expect(thrown(() => editPerson(db, 9999, { first: "x" })).code).toBe("CONTACT_NOT_FOUND");
  });
});

describe("delete and undelete", () => {
  test("delete removes every row and the next import skips them, counted as skippedDeleted", async () => {
    const ada = idOf("Ada Example");
    setNote(db, ada, { strength: 4, note: "tea" }, T2);
    setRole(db, ada, { title: "CTO" }, T2);
    expect(deletePerson(db, ada, T2)).toEqual({ name: "Ada Example" });
    for (const table of [...CONTACT_TABLES, "contacts"]) {
      const col = table === "contacts" ? "id" : "contact_id";
      expect(count(db, `SELECT COUNT(*) AS n FROM ${table} WHERE ${col} = ${ada}`), table).toBe(0);
    }
    expect(count(db, "SELECT COUNT(*) AS n FROM deleted_people")).toBe(1);
    // The link is not stored in readable form.
    expect(JSON.stringify(db.all("SELECT * FROM deleted_people"))).not.toContain("test-ada");

    const res = await importFixture(db, T3);
    // Ada is in Connections.csv, two messages and an invitation.
    expect(res.counts.skippedDeleted).toBe(4);
    expect(show(db, "Ada")).toEqual([]);
    expect(stats(db).deletedPeople).toBe(1);
  });

  test("deleting a hand-added person with a link also blocks that link's export contact", async () => {
    const { db: empty } = freshDb();
    const id = addPerson(empty, {
      first: "Ben",
      last: "S",
      profileUrl: "linkedin.com/in/test-ben",
    });
    deletePerson(empty, id);
    await importFixture(empty);
    expect(show(empty, "linkedin.com/in/test-ben")).toEqual([]);
    expect(show(empty, "Sample")).toEqual([]);
  });

  test("undelete by link lets the next import bring them back", async () => {
    deletePerson(db, idOf("Ben Sample"));
    expect(isDeletedLink(db, "https://www.linkedin.com/in/test-ben")).toBe(true);
    expect(isDeletedLink(db, "linkedin.com/in/test-ada")).toBe(false);
    expect(isDeletedLink(db, "not a link")).toBe(false);
    // Adding them back by hand is allowed; the deletion stays until undelete.
    addPerson(db, { first: "Ben", last: "Again", profileUrl: "linkedin.com/in/test-ben" });
    expect(isDeletedLink(db, "linkedin.com/in/test-ben")).toBe(true);
    expect(() => undeletePerson(db, "not a link")).toThrow(UsageError);
    expect(undeletePerson(db, "linkedin.com/in/someone-else")).toBe(false);
    expect(undeletePerson(db, "https://www.linkedin.com/in/test-ben/")).toBe(true);
    await importFixture(db, T3);
    expect((show(db, "Ben Sample") as ContactDetail).name).toBe("Ben Sample");
  });

  test("a deleted participant in a group message: the others' interactions are kept", async () => {
    const { db: empty } = freshDb();
    await importFixture(empty);
    const ben = (show(empty, "Ben Sample") as ContactDetail).id;
    deletePerson(empty, ben);
    empty.run("DELETE FROM interactions");
    await importFixture(empty);
    const dan = show(empty, "Dan Placeholder") as ContactDetail;
    expect(dan.interactions.byKind).toEqual({ message: 1, endorsement_received: 1 });
    expect(show(empty, "Ben")).toEqual([]);
  });
});

describe("merge", () => {
  test("suggests same-profile and same-name pairs, once each, never two export contacts", () => {
    const dan = idOf("Dan Placeholder");
    const hal = idOf("Hal Stub");
    const ada = idOf("Ada Example");
    const sameLink = addPerson(db, {
      first: "Hal",
      last: "Stub",
    });
    // addPerson refuses a link already here, so make the pair the way a later import would.
    db.run("UPDATE contacts SET profile_url = 'linkedin.com/in/test-dan' WHERE id = $id", {
      id: sameLink,
    });
    const ada2 = addPerson(db, { first: "ada", last: "EXAMPLE" });
    const ada3 = addPerson(db, { first: "Ada", last: "Example" });
    // Two export contacts with one name are never suggested.
    db.run("UPDATE contacts SET first_name = 'Eve', last_name = 'Demo' WHERE id = $id", {
      id: idOf("Gail Mock"),
    });
    const list = mergeSuggestions(db);
    const pairs = list.map((s) => [s.person.id, s.other.id, s.reason]);
    expect(pairs).toEqual([
      [sameLink, dan, "same-profile"],
      [ada2, ada, "same-name"],
      [ada3, ada, "same-name"],
      [ada3, ada2, "same-name"],
      [sameLink, hal, "same-name"],
    ]);
    expect(list[0]?.other).toMatchObject({
      name: "Dan Placeholder",
      company: "Initech LLC",
      addedByYou: false,
    });
    expect(list[3]?.other.addedByYou).toBe(true);
    expect(mergeSuggestions(db, { contactId: hal }).map((s) => s.person.id)).toEqual([sameLink]);
  });

  test("same-name matching ignores case and spacing but not accents", () => {
    expect(nameKey("  ZOË ", " Ñandú  van   Dijk")).toBe("zoë ñandú van dijk");
    addPerson(db, { first: "CHLOÉ", last: "  exemplo " });
    addPerson(db, { first: "Chloe", last: "Exemplo" });
    expect(mergeSuggestions(db).map((s) => [s.person.name, s.other.name])).toEqual([
      ["CHLOÉ exemplo", "Chloé Exemplo"],
    ]);
  });

  test("merge keeps the export contact whichever order the ids are given", () => {
    const ada = idOf("Ada Example");
    const a = addPerson(db, { first: "Ada", last: "Example" });
    expect(mergePeople(db, a, ada, T2)).toEqual({ keptId: ada, name: "Ada Example" });
    expect(showById(db, a)).toBeNull();
    const b = addPerson(db, { first: "Ada", last: "Example" });
    expect(mergePeople(db, ada, b, T2).keptId).toBe(ada);
    // Both hand-added: the one added first.
    const c = addPerson(db, { first: "Cy", last: "X" });
    const d = addPerson(db, { first: "Cy", last: "X" });
    expect(mergePeople(db, d, c, T2).keptId).toBe(c);
  });

  test("merge combines notes, keeps the newer strength and role, joins how-you-know, moves rows", () => {
    const ben = idOf("Ben Sample");
    const dan = idOf("Dan Placeholder");
    // A hand-added Ben with a note, newer strength and role, a link, how-you-know.
    const hand = addPerson(
      db,
      {
        first: "Ben",
        last: "Sample",
        profileUrl: "linkedin.com/in/ben-new",
        howKnown: "meetup",
        company: "Hooli",
      },
      T3,
    );
    setNote(db, ben, { strength: 2, note: "old note" }, T1);
    setNote(db, hand, { strength: 5, note: "new note" }, T3);
    setRole(db, ben, { company: "Acme" }, T1);
    // Ben (export) has no link here, so the hand-added one's moves over.
    db.run("UPDATE contacts SET profile_url = NULL WHERE id = $id", { id: ben });
    const interactions = detail(ben).interactions.total;

    mergePeople(db, hand, ben, T3);
    const merged = detail(ben);
    expect(merged).toMatchObject({
      name: "Ben Sample",
      note: "old note\n\nnew note",
      strength: 5,
      role: { company: "Hooli", title: null, updatedAt: T3.toISOString() },
      howKnown: "meetup",
      profileUrl: "linkedin.com/in/ben-new",
      addedByYou: false,
    });
    expect(merged.interactions.total).toBe(interactions);
    expect(getNote(db, hand)).toBeNull();
    expect(getRole(db, hand)).toBeNull();
    expect(count(db, `SELECT COUNT(*) AS n FROM contacts WHERE id = ${hand}`)).toBe(0);

    // Rows on a hand-added person (from an earlier merge) move too.
    const x = addPerson(db, { first: "X", last: "Y", howKnown: "work" });
    const y = addPerson(db, { first: "X", last: "Y", howKnown: "school" });
    db.run("UPDATE interactions SET contact_id = $y WHERE contact_id = $dan", { y, dan });
    mergePeople(db, y, x, T3);
    expect(detail(x)).toMatchObject({ howKnown: "work; school", interactions: { total: 2 } });
  });

  test("how-you-know moved onto an export contact by a merge can still be edited and cleared", () => {
    const ada = idOf("Ada Example");
    const hand = addPerson(db, { first: "Ada", last: "Example", howKnown: "meetup" });
    mergePeople(db, hand, ada, T2);
    expect(detail(ada).howKnown).toBe("meetup");
    editPerson(db, ada, { howKnown: "conference" });
    expect(detail(ada).howKnown).toBe("conference");
    editPerson(db, ada, { howKnown: null });
    expect(detail(ada).howKnown).toBeNull();
    // Cleared, it is an ordinary export contact again: the link never was editable.
    expect(thrown(() => editPerson(db, ada, { howKnown: "x" })).message).toBe(
      "only people you added can have that changed",
    );
    expect(thrown(() => editPerson(db, ada, { profileUrl: null })).message).toBe(
      "only people you added can have that changed",
    );
  });

  test("merge refuses a combined note over 5000 characters and changes nothing", () => {
    const ada = idOf("Ada Example");
    const hand = addPerson(db, { first: "Ada", last: "Example" });
    setNote(db, ada, { note: "a".repeat(3000) }, T1);
    setNote(db, hand, { note: "b".repeat(3000) }, T2);
    expect(thrown(() => mergePeople(db, ada, hand, T3)).code).toBe("NOTE_TOO_LONG");
    expect(getNote(db, ada)?.note).toBe("a".repeat(3000));
    expect(getNote(db, hand)?.note).toBe("b".repeat(3000));
    // How-you-know over 200 is refused the same way.
    const p = addPerson(db, { first: "P", last: "Q", howKnown: "x".repeat(150) });
    const q = addPerson(db, { first: "P", last: "Q", howKnown: "y".repeat(150) });
    expect(thrown(() => mergePeople(db, p, q)).message).toBe("how you know them is too long");
    expect(detail(q).howKnown).toBe("y".repeat(150));
  });

  test("merge of two export contacts is refused", () => {
    const ada = idOf("Ada Example");
    const e = thrown(() => mergePeople(db, ada, idOf("Ben Sample")));
    expect(e).toBeInstanceOf(UsageError);
    expect(e.message).toBe("only people you added can be merged");
    expect(thrown(() => mergePeople(db, ada, ada)).code).toBe("USAGE_ERROR");
    expect(thrown(() => mergePeople(db, ada, 9999)).code).toBe("CONTACT_NOT_FOUND");
  });

  test("not the same person hides the pair, in either order", () => {
    const ada = idOf("Ada Example");
    const a = addPerson(db, { first: "Ada", last: "Example" });
    const b = addPerson(db, { first: "Ada", last: "Example" });
    expect(mergeSuggestions(db)).toHaveLength(3);
    dismissMerge(db, ada, a, T2);
    dismissMerge(db, b, a, T2);
    dismissMerge(db, a, b, T2); // again, other order: no error, no second row
    expect(mergeSuggestions(db).map((s) => [s.person.id, s.other.id])).toEqual([[b, ada]]);
    expect(count(db, "SELECT COUNT(*) AS n FROM merge_dismissed")).toBe(2);
    deletePerson(db, a);
    expect(count(db, "SELECT COUNT(*) AS n FROM merge_dismissed")).toBe(0);
  });
});

describe("outreach (F-211)", () => {
  test("delete removes outreach and events", () => {
    const ada = idOf("Ada Example");
    setOutreach(db, ada, { stage: "contacted", on: "2026-12-14" }, T1, "2026-12-21");
    setOutreach(db, ada, { stage: "replied", on: "2026-12-15" }, T2, "2026-12-21");
    deletePerson(db, ada, T2);
    expect(count(db, "SELECT COUNT(*) AS n FROM outreach")).toBe(0);
    expect(count(db, "SELECT COUNT(*) AS n FROM outreach_events")).toBe(0);
  });

  test("merge keeps the newer outreach and both histories, without duplicates", () => {
    const ben = idOf("Ben Sample");
    const hand = addPerson(db, { first: "Ben", last: "Sample" }, T1);
    setOutreach(db, ben, { stage: "contacted", on: "2026-12-01" }, T1, "2026-12-21");
    setOutreach(db, hand, { stage: "contacted", on: "2026-12-01", company: "Hooli" }, T2);
    setOutreach(db, hand, { stage: "meeting", on: "2026-12-05" }, T3, "2026-12-21");
    mergePeople(db, hand, ben, T3);
    expect(getOutreach(db, ben)).toEqual({
      stage: "meeting",
      company: "Hooli",
      startedOn: "2026-12-01",
      stageOn: "2026-12-05",
      followUpOn: null,
      updatedAt: T3.toISOString(),
      events: [
        { stage: "contacted", on: "2026-12-01" },
        { stage: "meeting", on: "2026-12-05" },
      ],
    });
    expect(getOutreach(db, hand)).toBeNull();
    expect(count(db, "SELECT COUNT(*) AS n FROM outreach_events")).toBe(2);
  });

  test("previewMerge counts outreach rows", () => {
    const ben = idOf("Ben Sample");
    const hand = addPerson(db, { first: "Ben", last: "Sample" }, T1);
    setOutreach(db, hand, { stage: "contacted", on: "2026-12-01" }, T2);
    setOutreach(db, hand, { stage: "replied", on: "2026-12-02" }, T2);
    expect(previewMerge(db, hand, ben).moves).toEqual({ outreach: 1, outreach_events: 2 });
  });

  test("person record has outreach (version 2 and later)", () => {
    const ada = idOf("Ada Example");
    setOutreach(db, ada, { stage: "contacted", on: "2026-12-14" }, T2, "2026-12-21");
    const r = personRecord(db, ada, T3);
    expect(r?.version).toBe(5);
    expect(r?.outreach).toMatchObject({ stage: "contacted", followUpOn: "2026-12-21" });
    expect(r?.outreach?.events).toEqual([{ stage: "contacted", on: "2026-12-14" }]);
    expect(r?.contact).not.toHaveProperty("outreach");
  });
});

describe("reconnect skips (F-213)", () => {
  test("delete removes the skip", () => {
    const ada = idOf("Ada Example");
    skipReconnect(db, ada, "2026-12-21");
    deletePerson(db, ada, T2);
    expect(count(db, "SELECT COUNT(*) AS n FROM reconnect_skips")).toBe(0);
  });

  test("merge keeps the later skip, on the kept person", () => {
    const ben = idOf("Ben Sample");
    const hand = addPerson(db, { first: "Ben", last: "Sample" }, T1);
    skipReconnect(db, ben, "2026-12-10");
    skipReconnect(db, hand, "2026-12-20");
    expect(previewMerge(db, hand, ben).moves).toEqual({ reconnect_skips: 1 });
    mergePeople(db, hand, ben, T3);
    expect(getReconnectSkip(db, ben)).toEqual({ skippedOn: "2026-12-20", untilDay: "2026-12-27" });
    expect(count(db, "SELECT COUNT(*) AS n FROM reconnect_skips")).toBe(1);
  });

  test("merge keeps the kept person's skip when the other has none", () => {
    const ben = idOf("Ben Sample");
    const hand = addPerson(db, { first: "Ben", last: "Sample" }, T1);
    skipReconnect(db, hand, "2026-12-20");
    mergePeople(db, hand, ben, T3);
    expect(getReconnectSkip(db, ben)).toEqual({ skippedOn: "2026-12-20", untilDay: "2026-12-27" });
  });

  test("person record has the skip (version 4)", () => {
    const ada = idOf("Ada Example");
    expect(personRecord(db, ada, T3)?.reconnectSkip).toBeNull();
    skipReconnect(db, ada, "2026-12-21");
    const r = personRecord(db, ada, T3);
    expect(r?.version).toBe(5);
    expect(r?.reconnectSkip).toEqual({ skippedOn: "2026-12-21", untilDay: "2026-12-28" });
  });
});

describe("person record and lookups", () => {
  test("person record has every field, interactions oldest first, and the email", () => {
    const ada = idOf("Ada Example");
    setNote(db, ada, { strength: 5, note: "tea" }, T2);
    const r = personRecord(db, ada, T3);
    expect(r).toMatchObject({
      format: "rolodex-person",
      version: 5,
      exportedAt: T3.toISOString(),
      outreach: null,
      contact: { id: ada, name: "Ada Example", email: "ada@example.com", strength: 5, note: "tea" },
      history: [
        { company: "Acme, Inc.", title: "Staff Engineer", observedOn: FIXTURE_DATE, byYou: false },
      ],
    });
    expect(r?.contact).not.toHaveProperty("estimate");
    const at = r?.interactions.map((i) => i.occurredAt) ?? [];
    expect(at).toHaveLength(3);
    expect([...at].sort()).toEqual(at);
    expect(r?.interactions[0]).toEqual({
      kind: "invitation",
      direction: "out",
      occurredAt: "2026-12-07",
    });
    expect(personRecord(db, 9999)).toBeNull();
  });

  test("hand-added people show in who-at, targets and search, not in where, fill-in or connections", () => {
    const before = stats(db);
    const fillBefore = fillInList(db).total;
    const id = addPerson(db, {
      first: "Rae",
      last: "Cruiter",
      company: "Hooli",
      title: "Recruiter",
    });
    expect(whoAt(db, "Hooli").map((r) => r.name)).toContain("Rae Cruiter");
    addTarget(db, "Hooli");
    expect(listTargets(db)[0]?.paths.map((p) => p.name)).toContain("Rae Cruiter");
    expect((show(db, "rae") as ContactDetail).id).toBe(id);
    expect(where(db).companies.find((c) => c.company === "Hooli")?.count).toBe(1);
    addPerson(db, { first: "No", last: "Company" });
    expect(fillInList(db).total).toBe(fillBefore);
    const after = stats(db);
    expect(after.connections).toBe(before.connections);
    expect(after.contacts).toBe(before.contacts + 2);
    expect(after.addedByYou).toBe(2);
  });

  test("show finds accented capitals: Ñandú, ñandú and 'zoë ñandú'", () => {
    const id = addPerson(db, { first: "Zoë", last: "Ñandú" });
    for (const q of ["Ñandú", "ñandú", "zoë ñandú", "ZOË", "  zoë   ñandú "]) {
      expect((show(db, q) as ContactDetail).id, q).toBe(id);
      expect(countByName(db, q), q).toBe(1);
    }
    expect(show(db, "nandu")).toEqual([]);
    // Wildcards are text, not patterns.
    expect(show(db, "%")).toEqual([]);
    expect(show(db, "_")).toEqual([]);
    // Several matches: a list sorted by last name.
    expect((show(db, "ex") as ContactMatch[]).map((m) => m.name)).toEqual([
      "Ada Example",
      "Chloé Exemplo",
    ]);
    expect(() => show(db, "   ")).toThrow("show needs a name or profile URL");
  });

  test("a link shared by a hand-added person and an export contact lists both", () => {
    const hand = addPerson(db, { first: "Ben", last: "Two" });
    db.run("UPDATE contacts SET profile_url = 'linkedin.com/in/test-ben' WHERE id = $id", {
      id: hand,
    });
    const found = show(db, "https://www.linkedin.com/in/test-ben") as ContactMatch[];
    expect(found.map((m) => m.id)).toEqual([idOf("Ben Sample"), hand]);
  });
});
