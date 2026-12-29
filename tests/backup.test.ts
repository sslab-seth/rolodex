import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openExport } from "../src/core/bun";
import {
  addPerson,
  addTarget,
  type ContactDetail,
  checkBackupSize,
  createBackup,
  deletePerson,
  dismissMerge,
  editPerson,
  findTarget,
  getNote,
  getOutreach,
  getPitch,
  getReconnectSkip,
  getRole,
  getSearchRole,
  importExport,
  isEmptyBackup,
  listTargets,
  mergeSuggestions,
  parseBackup,
  RolodexError,
  restoreBackup,
  type SqlDatabase,
  setLastInTouch,
  setNote,
  setOutreach,
  setPitch,
  setRole,
  setSearchRole,
  setTargetRole,
  show,
  skipReconnect,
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
    rolesForTargets: 0,
    searchRoleRestored: false,
    peopleAdded: 0,
    peopleDeleted: 0,
    namesRestored: 0,
    outreachRestored: 0,
    outreachKept: 0,
    pitchRestored: false,
    applicationsRestored: 0,
    applicationsKept: 0,
    reconnectSkipsRestored: 0,
    lastInTouchRestored: 0,
  });
  importExport(fresh, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }), T3);
  expect(restoreBackup(fresh, text, T3)).toEqual({
    restored: 2,
    kept: 0,
    rolesRestored: 2,
    rolesKept: 0,
    notFound: [],
    targetsAdded: 0,
    rolesForTargets: 0,
    searchRoleRestored: false,
    peopleAdded: 0,
    peopleDeleted: 0,
    namesRestored: 0,
    outreachRestored: 0,
    outreachKept: 0,
    pitchRestored: false,
    applicationsRestored: 0,
    applicationsKept: 0,
    reconnectSkipsRestored: 0,
    lastInTouchRestored: 0,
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
    peopleAdded: 0,
    peopleDeleted: 0,
    namesRestored: 0,
    outreachRestored: 0,
    outreachKept: 0,
    pitchRestored: false,
    applicationsRestored: 0,
    applicationsKept: 0,
    reconnectSkipsRestored: 0,
    lastInTouchRestored: 0,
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
    expect(code(edit((b) => Object.assign(b, { version: 9 })))).toBe("BACKUP_TOO_NEW");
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

describe("version 3: people, names, deletions", () => {
  test("version 3 round trip: people, names, deletions and not-same pairs", async () => {
    const zoe = addPerson(
      db,
      {
        first: "Zoë",
        last: "Ñandú",
        profileUrl: "linkedin.com/in/test-zoe",
        howKnown: "meetup",
        company: "Hooli",
      },
      T2,
    );
    setNote(db, zoe, { strength: 3, note: "recruiter" }, T2);
    const ada = idOf(db, "Ada Example");
    const ada2 = addPerson(db, { first: "Ada", last: "Example" }, T2);
    dismissMerge(db, ada2, ada, T2);
    editPerson(db, idOf(db, "Hal Stub"), { first: "Harold" }, T2);
    deletePerson(db, idOf(db, "Eve Demo"), T2);
    const file = createBackup(db, T3);
    expect(file.version).toBe(8);
    expect(file.people).toHaveLength(2);
    expect(file.names).toEqual([
      {
        profileKey: "linkedin.com/in/test-hal",
        firstName: "Harold",
        lastName: "Stub",
        updatedAt: T2.toISOString(),
      },
    ]);
    expect(file.deleted).toHaveLength(1);
    expect(file.notSame).toHaveLength(1);
    expect(JSON.stringify(file)).not.toContain("test-eve");

    const other = await imported();
    expect(restoreBackup(other, JSON.stringify(file), T3)).toMatchObject({
      peopleAdded: 2,
      peopleDeleted: 1,
      namesRestored: 1,
      notFound: [],
    });
    const there = show(other, "Zoë") as ContactDetail;
    expect(there).toMatchObject({
      addedByYou: true,
      howKnown: "meetup",
      profileUrl: "linkedin.com/in/test-zoe",
      note: "recruiter",
      current: { company: "Hooli" },
    });
    expect(show(other, "Eve")).toEqual([]);
    expect((show(other, "Harold") as ContactDetail).nameByYou).toBe(true);
    expect(mergeSuggestions(other)).toEqual([]); // the dismissed pair stays dismissed
    // Restoring again adds nothing and never overwrites the hand-added person.
    editPerson(other, there.id, { howKnown: "changed here" }, T3);
    expect(restoreBackup(other, JSON.stringify(file), T3)).toMatchObject({
      peopleAdded: 0,
      peopleDeleted: 0,
      namesRestored: 0,
      outreachRestored: 0,
      outreachKept: 0,
      pitchRestored: false,
      applicationsRestored: 0,
      applicationsKept: 0,
      reconnectSkipsRestored: 0,
      lastInTouchRestored: 0,
    });
    expect((show(other, "Zoë") as ContactDetail).howKnown).toBe("changed here");
    expect(createBackup(other, T3)).toMatchObject({
      deleted: file.deleted,
      notSame: file.notSame,
    });
  });

  test("a damaged person entry is BACKUP_ERROR naming its position, never its contents", () => {
    addPerson(db, { first: "Zoë", last: "N", profileUrl: "linkedin.com/in/test-zoe" }, T2);
    const good = JSON.stringify(createBackup(db, T3));
    const message = (fn: (b: Record<string, unknown[]>) => void) => {
      const b = JSON.parse(good);
      fn(b);
      try {
        parseBackup(JSON.stringify(b));
      } catch (e) {
        expect((e as RolodexError).code).toBe("BACKUP_ERROR");
        expect((e as Error).message).not.toContain("SECRET");
        return (e as Error).message;
      }
      return "ok";
    };
    const person = (bad: object) => message((b) => Object.assign(b.people?.[0] as object, bad));
    for (const bad of [
      { profileKey: "linkedin.com/in/SECRET" },
      { profileKey: "person:SECRET" },
      { firstName: null, lastName: "  " },
      { firstName: `SECRET${"x".repeat(100)}` },
      { firstName: 5 },
      { profileUrl: "https://evil.example/SECRET" },
      { howKnown: `SECRET${"x".repeat(200)}` },
      { addedAt: "SECRET" },
    ]) {
      expect(person(bad), JSON.stringify(bad).slice(0, 30)).toBe(
        "not a usable rolodex notes file: person 1",
      );
    }
    expect(message((b) => b.deleted?.push("SECRET"))).toContain("deleted person 1");
    expect(message((b) => b.names?.push({ profileKey: "person:0123456789abcdef" }))).toContain(
      "name 1",
    );
    expect(
      message((b) => b.notSame?.push({ personKey: "linkedin.com/in/x", otherKey: "SECRET" })),
    ).toContain("not-same pair 1");
    expect(message((b) => Object.assign(b, { people: "SECRET" }))).toContain("missing a list");
    // A version 2 file needs none of the new lists.
    expect(
      message((b) => {
        Object.assign(b, { version: 2 });
        for (const k of ["people", "names", "deleted", "notSame"]) delete b[k];
      }),
    ).toBe("ok");
  });

  test("restoring a deletion removes the person and later imports skip them", async () => {
    deletePerson(db, idOf(db, "Ben Sample"), T2);
    const file = JSON.stringify(createBackup(db, T3));
    const other = await imported();
    setNote(other, idOf(other, "Ben Sample"), { note: "here" }, T2);
    expect(restoreBackup(other, file, T3).peopleDeleted).toBe(1);
    expect(show(other, "Ben")).toEqual([]);
    const src = await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE });
    const res = importExport(other, { ...src, sha256: "again" }, T3);
    expect(res.counts.skippedDeleted).toBeGreaterThan(0);
    expect(show(other, "Ben")).toEqual([]);
  });
});

describe("version 4: the roles wanted (F-210)", () => {
  const withRoles = () => {
    setSearchRole(db, "Product Manager");
    setTargetRole(db, findTarget(db, "Acme")?.id as number, "Staff Engineer");
    return JSON.stringify(createBackup(db, T2));
  };

  test("v4 round trip keeps search role and target roles", async () => {
    const file = withRoles();
    const parsed = JSON.parse(file);
    expect(parsed.version).toBe(8);
    expect(parsed.searchRole).toBe("Product Manager");
    expect(parsed.targets).toEqual([
      { name: "Acme, Inc.", createdAt: T1.toISOString(), role: "Staff Engineer" },
      { name: "Nobody Corp", createdAt: T1.toISOString(), role: null },
    ]);
    const other = await imported();
    expect(restoreBackup(other, file, T3)).toMatchObject({
      targetsAdded: 2,
      rolesForTargets: 1,
      searchRoleRestored: true,
    });
    expect(getSearchRole(other)).toBe("Product Manager");
    expect(findTarget(other, "Acme")?.role).toBe("Staff Engineer");
    expect(JSON.stringify(createBackup(other, T2))).toBe(file);
  });

  test("v3 file restores with roles null", async () => {
    const v3 = JSON.parse(withRoles());
    v3.version = 3;
    // A version 3 file has neither field; anything there is ignored.
    v3.searchRole = 42;
    v3.targets[0].role = { not: "read" };
    const other = await imported();
    expect(restoreBackup(other, JSON.stringify(v3), T3)).toMatchObject({
      targetsAdded: 2,
      rolesForTargets: 0,
      searchRoleRestored: false,
    });
    expect(getSearchRole(other)).toBeNull();
    expect(findTarget(other, "Acme")?.role).toBeNull();
  });

  test("restore keeps the role already set", async () => {
    const file = withRoles();
    const other = await imported();
    setSearchRole(other, "Designer");
    addTarget(other, "Acme", T1, { role: "Recruiter" });
    expect(restoreBackup(other, file, T3)).toMatchObject({
      targetsAdded: 1,
      rolesForTargets: 0,
      searchRoleRestored: false,
    });
    expect(getSearchRole(other)).toBe("Designer");
    expect(findTarget(other, "Acme")?.role).toBe("Recruiter");
  });

  test("a bad role in a file is BACKUP_ERROR without quoting it", () => {
    const good = JSON.parse(withRoles());
    const bad = [
      (b: typeof good) => (b.searchRole = "&&"),
      (b: typeof good) => (b.searchRole = `SECRET${"x".repeat(300)}`),
      (b: typeof good) => (b.searchRole = 5),
      (b: typeof good) => (b.targets[0].role = `SECRET${"x".repeat(300)}`),
      (b: typeof good) => (b.targets[0].role = 7),
      (b: typeof good) => delete b.targets[0].role,
    ];
    for (const change of bad) {
      const b = structuredClone(good);
      change(b);
      try {
        parseBackup(JSON.stringify(b));
        throw new Error("accepted");
      } catch (e) {
        expect(e).toBeInstanceOf(RolodexError);
        expect((e as RolodexError).code).toBe("BACKUP_ERROR");
        expect((e as Error).message).not.toContain("SECRET");
      }
    }
    expect(parseBackup(JSON.stringify(good)).searchRole).toBe("Product Manager");
  });
});

describe("version 5: outreach and the pitch (F-211)", () => {
  const withOutreach = () => {
    const ada = idOf(db, "Ada Example");
    setOutreach(db, ada, { stage: "contacted", on: "2026-12-14" }, T1, "2026-12-14");
    setOutreach(db, ada, { stage: "replied", on: "2026-12-15", followUpOn: "2026-12-29" }, T2);
    setPitch(db, "I lead platform teams.");
    return JSON.stringify(createBackup(db, T2));
  };

  test("v5 round trip keeps outreach, events and pitch", async () => {
    const file = withOutreach();
    const parsed = JSON.parse(file);
    expect(parsed.pitch).toBe("I lead platform teams.");
    expect(parsed.outreach).toEqual([
      {
        profileKey: "linkedin.com/in/test-ada",
        stage: "replied",
        company: "Hooli",
        startedOn: "2026-12-14",
        stageOn: "2026-12-15",
        followUpOn: "2026-12-29",
        updatedAt: T2.toISOString(),
        events: [
          { stage: "contacted", on: "2026-12-14" },
          { stage: "replied", on: "2026-12-15" },
        ],
      },
    ]);
    const other = await imported();
    expect(restoreBackup(other, file, T3)).toMatchObject({
      outreachRestored: 1,
      outreachKept: 0,
      pitchRestored: true,
      applicationsRestored: 0,
      applicationsKept: 0,
      reconnectSkipsRestored: 0,
      lastInTouchRestored: 0,
    });
    expect(JSON.stringify(createBackup(other, T2))).toBe(file);
  });

  test("v4 file restores with no outreach", async () => {
    const v4 = JSON.parse(withOutreach());
    v4.version = 4;
    v4.outreach = "ignored";
    v4.pitch = 42;
    const other = await imported();
    expect(restoreBackup(other, JSON.stringify(v4), T3)).toMatchObject({
      restored: 2,
      outreachRestored: 0,
      pitchRestored: false,
      applicationsRestored: 0,
      applicationsKept: 0,
      reconnectSkipsRestored: 0,
      lastInTouchRestored: 0,
    });
    expect(getOutreach(other, idOf(other, "Ada Example"))).toBeNull();
    expect(getPitch(other)).toBeNull();
  });

  test("newer outreach wins, events are unioned, pitch kept when set", async () => {
    const file = withOutreach();
    const other = await imported();
    const ada = idOf(other, "Ada Example");
    setPitch(other, "Mine.");
    // Newer here: kept, but the file's events are added.
    setOutreach(other, ada, { stage: "meeting", on: "2026-12-16" }, T3, "2026-12-16");
    expect(restoreBackup(other, file, T3)).toMatchObject({
      outreachRestored: 0,
      outreachKept: 1,
      pitchRestored: false,
      applicationsRestored: 0,
      applicationsKept: 0,
      reconnectSkipsRestored: 0,
      lastInTouchRestored: 0,
    });
    expect(getPitch(other)).toBe("Mine.");
    expect(getOutreach(other, ada)).toMatchObject({
      stage: "meeting",
      events: [
        { stage: "contacted", on: "2026-12-14" },
        { stage: "replied", on: "2026-12-15" },
        { stage: "meeting", on: "2026-12-16" },
      ],
    });
    // Older here: the file's record wins.
    const third = await imported();
    const ada3 = idOf(third, "Ada Example");
    setOutreach(third, ada3, { stage: "closed", on: "2026-12-10" }, T1, "2026-12-10");
    expect(restoreBackup(third, file, T3).outreachRestored).toBe(1);
    expect(getOutreach(third, ada3)).toMatchObject({ stage: "replied", events: { length: 3 } });
  });

  test("a bad outreach entry is BACKUP_ERROR without quoting it", () => {
    const good = JSON.parse(withOutreach());
    const bad = [
      (b: typeof good) => (b.outreach[0].stage = "SECRET"),
      (b: typeof good) => (b.outreach[0].stageOn = "SECRET"),
      (b: typeof good) => (b.outreach[0].stageOn = "2026-02-30"),
      (b: typeof good) => (b.outreach[0].followUpOn = 5),
      (b: typeof good) => (b.outreach[0].company = `SECRET${"x".repeat(300)}`),
      (b: typeof good) => (b.outreach[0].updatedAt = "SECRET"),
      (b: typeof good) => (b.outreach[0].profileKey = "SECRET"),
      (b: typeof good) => (b.outreach[0].events = [{ stage: "SECRET", on: "2026-12-14" }]),
      (b: typeof good) => (b.outreach[0].events = "SECRET"),
      (b: typeof good) => (b.outreach = {}),
      (b: typeof good) => (b.pitch = `SECRET${"x".repeat(600)}`),
      (b: typeof good) => (b.pitch = 3),
    ];
    for (const change of bad) {
      const b = structuredClone(good);
      change(b);
      try {
        parseBackup(JSON.stringify(b));
        throw new Error("accepted");
      } catch (e) {
        expect(e).toBeInstanceOf(RolodexError);
        expect((e as RolodexError).code).toBe("BACKUP_ERROR");
        expect((e as Error).message).not.toContain("SECRET");
      }
    }
  });
});

describe("version 7: reconnect skips (F-213)", () => {
  const withSkip = () => {
    skipReconnect(db, idOf(db, "Ada Example"), "2026-12-21");
    return JSON.stringify(createBackup(db, T2));
  };

  test("v7 round trip keeps skips", async () => {
    const file = withSkip();
    expect(JSON.parse(file).reconnectSkips).toEqual([
      { profileKey: "linkedin.com/in/test-ada", skippedOn: "2026-12-21", untilDay: "2026-12-28" },
    ]);
    const other = await imported();
    expect(restoreBackup(other, file, T3).reconnectSkipsRestored).toBe(1);
    expect(getReconnectSkip(other, idOf(other, "Ada Example"))).toEqual({
      skippedOn: "2026-12-21",
      untilDay: "2026-12-28",
    });
    expect(JSON.stringify(createBackup(other, T2))).toBe(file);
  });

  test("a v6 file restores with no skips", async () => {
    const v6 = JSON.parse(withSkip());
    v6.version = 6;
    v6.reconnectSkips = "ignored";
    const other = await imported();
    expect(restoreBackup(other, JSON.stringify(v6), T3).reconnectSkipsRestored).toBe(0);
    expect(getReconnectSkip(other, idOf(other, "Ada Example"))).toBeNull();
  });

  test("keeps the later skip, and reports unknown people", async () => {
    const good = JSON.parse(withSkip());
    good.reconnectSkips.push({
      profileKey: "linkedin.com/in/test-nobody",
      skippedOn: "2026-12-21",
      untilDay: "2026-12-28",
    });
    const file = JSON.stringify(good);
    const later = await imported();
    const ada = idOf(later, "Ada Example");
    skipReconnect(later, ada, "2026-12-22");
    const r = restoreBackup(later, file, T3);
    expect(r.reconnectSkipsRestored).toBe(0);
    expect(r.notFound).toEqual(["linkedin.com/in/test-nobody"]);
    expect(getReconnectSkip(later, ada)?.untilDay).toBe("2026-12-29");
    const earlier = await imported();
    const ada2 = idOf(earlier, "Ada Example");
    skipReconnect(earlier, ada2, "2026-12-01");
    expect(restoreBackup(earlier, file, T3).reconnectSkipsRestored).toBe(1);
    expect(getReconnectSkip(earlier, ada2)?.untilDay).toBe("2026-12-28");
  });

  test("a bad skip is BACKUP_ERROR without quoting it", () => {
    const good = JSON.parse(withSkip());
    const bad = [
      (b: typeof good) => (b.reconnectSkips[0].profileKey = "SECRET"),
      (b: typeof good) => (b.reconnectSkips[0].skippedOn = "SECRET"),
      (b: typeof good) => (b.reconnectSkips[0].untilDay = "2026-02-30"),
      (b: typeof good) => (b.reconnectSkips[0].untilDay = "2026-12-21"),
      (b: typeof good) => (b.reconnectSkips[0].untilDay = "2099-01-01"),
      (b: typeof good) => (b.reconnectSkips = {}),
    ];
    for (const change of bad) {
      const b = structuredClone(good);
      change(b);
      try {
        parseBackup(JSON.stringify(b));
        throw new Error("accepted");
      } catch (e) {
        expect(e).toBeInstanceOf(RolodexError);
        expect((e as RolodexError).code).toBe("BACKUP_ERROR");
        expect((e as Error).message).not.toContain("SECRET");
      }
    }
  });
});

describe("version 8: last in touch (F-231)", () => {
  const withDay = () => {
    setLastInTouch(db, idOf(db, "Ada Example"), "2026-10-01", "2026-12-17", T2);
    return JSON.stringify(createBackup(db, T2));
  };
  const handSet = (d: SqlDatabase) =>
    d.get<{ day: string }>("SELECT day FROM last_in_touch WHERE contact_id = $id", {
      id: idOf(d, "Ada Example"),
    })?.day ?? null;

  test("v8 round trip keeps the hand-set day", async () => {
    const file = withDay();
    expect(JSON.parse(file).lastInTouch).toEqual([
      { profileKey: "linkedin.com/in/test-ada", day: "2026-10-01", updatedAt: T2.toISOString() },
    ]);
    const other = await imported();
    expect(restoreBackup(other, file, T3).lastInTouchRestored).toBe(1);
    expect(handSet(other)).toBe("2026-10-01");
    expect(JSON.stringify(createBackup(other, T2))).toBe(file);
  });

  test("a v7 file restores with no days", async () => {
    const v7 = JSON.parse(withDay());
    v7.version = 7;
    v7.lastInTouch = "ignored";
    const other = await imported();
    expect(restoreBackup(other, JSON.stringify(v7), T3).lastInTouchRestored).toBe(0);
    expect(handSet(other)).toBeNull();
  });

  test("keeps the later day", async () => {
    const file = withDay();
    const later = await imported();
    setLastInTouch(later, idOf(later, "Ada Example"), "2026-11-01", "2026-12-17", T1);
    expect(restoreBackup(later, file, T3).lastInTouchRestored).toBe(0);
    expect(handSet(later)).toBe("2026-11-01");
    const earlier = await imported();
    setLastInTouch(earlier, idOf(earlier, "Ada Example"), "2026-01-01", "2026-12-17", T3);
    expect(restoreBackup(earlier, file, T3).lastInTouchRestored).toBe(1);
    expect(handSet(earlier)).toBe("2026-10-01");
  });

  test("a bad day is BACKUP_ERROR without quoting it", () => {
    const good = JSON.parse(withDay());
    const bad = [
      (b: typeof good) => (b.lastInTouch[0].profileKey = "SECRET"),
      (b: typeof good) => (b.lastInTouch[0].day = "SECRET"),
      (b: typeof good) => (b.lastInTouch[0].day = "2026-02-30"),
      (b: typeof good) => (b.lastInTouch[0].updatedAt = "SECRET"),
      (b: typeof good) => (b.lastInTouch = {}),
    ];
    for (const change of bad) {
      const b = structuredClone(good);
      change(b);
      try {
        parseBackup(JSON.stringify(b));
        throw new Error("accepted");
      } catch (e) {
        expect(e).toBeInstanceOf(RolodexError);
        expect((e as RolodexError).code).toBe("BACKUP_ERROR");
        expect((e as Error).message).not.toContain("SECRET");
      }
    }
  });
});

describe("isEmptyBackup", () => {
  test("true for a fresh database; false with only outreach, only a deletion, only a search role, only a pitch, or only a skip", async () => {
    expect(isEmptyBackup(createBackup(freshDb().db))).toBe(true);
    const withOne = async (change: (db: SqlDatabase) => void) => {
      const db = await imported();
      expect(isEmptyBackup(createBackup(db))).toBe(true);
      change(db);
      return isEmptyBackup(createBackup(db));
    };
    expect(
      await withOne((db) => setOutreach(db, idOf(db, "Ada Example"), { stage: "contacted" }, T1)),
    ).toBe(false);
    expect(await withOne((db) => deletePerson(db, idOf(db, "Ben Sample"), T1))).toBe(false);
    expect(await withOne((db) => setSearchRole(db, "Engineer"))).toBe(false);
    expect(await withOne((db) => setPitch(db, "I build things."))).toBe(false);
    expect(await withOne((db) => skipReconnect(db, idOf(db, "Ada Example"), "2026-12-21"))).toBe(
      false,
    );
    expect(
      await withOne((db) =>
        setLastInTouch(db, idOf(db, "Ada Example"), "2026-12-01", "2026-12-21"),
      ),
    ).toBe(false);
  });
});
