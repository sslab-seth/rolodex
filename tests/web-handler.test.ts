import { describe, expect, test } from "bun:test";
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { type BrowserDb, openBrowserDb } from "../src/core/browser";
import type {
  Application,
  ApplicationList,
  ApplicationRow,
  ChannelReport,
  CompanyCandidate,
  ContactDetail,
  DataSummary,
  Draft,
  FillInList,
  ImportResult,
  LostTouchRow,
  MergeSuggestion,
  NameMatches,
  OutreachList,
  ReconnectList,
  RestoreResult,
  Stats,
  Target,
  TargetRow,
  WhereResult,
  WhoAtRow,
} from "../src/core/index";
import { localDay, MAX_PASTE_CHARS, RolodexError } from "../src/core/index";
import { generateExport, toZip } from "../src/sample/generate";
import { AppError, Client, type WorkerLike } from "../src/web/client";
import { createHandler, type HandlerDeps } from "../src/web/handler";
import type { Reply, Request, SearchResult, Source } from "../src/web/protocol";
import { fixtureFiles, withEdit } from "./helpers";

const sqlite3 = await sqlite3InitModule();
const memory = () => openBrowserDb({ sqlite3, memory: true });
const blocked = () =>
  Promise.reject(new RolodexError("rolodex storage is unavailable", "STORAGE_UNAVAILABLE"));

const ZIP_NAME = "Complete_LinkedInDataExport_12-15-2026.zip";
const zipFile = (files: Map<string, string>, name = ZIP_NAME) =>
  new File([new Uint8Array(toZip(files))], name);
const fixtureZip = (name?: string) => zipFile(fixtureFiles(), name);
/** The user's day, as the page sends it. */
const TODAY = "2026-12-21";

type Body = Request extends infer R
  ? R extends Request
    ? Omit<R, "id" | "source">
    : never
  : never;

function setup(deps: Partial<HandlerDeps> = {}) {
  const handle = createHandler({ openMine: memory, openSample: memory, ...deps });
  let id = 0;
  const send = (body: Body, source: Source = "mine"): Promise<Reply> =>
    handle({ ...body, id: ++id, source } as Request);
  /** The reply's data; fails the test on an error reply. */
  async function ok<T>(body: Body, source: Source = "mine"): Promise<T> {
    const r = await send(body, source);
    if (!r.ok) throw new Error(`${body.type}: ${r.error.code}`);
    return r.data as T;
  }
  async function code(body: Body, source: Source = "mine"): Promise<string> {
    const r = await send(body, source);
    return r.ok ? "ok" : r.error.code;
  }
  const importZip = (file: File, exportDate?: string): Body => ({
    type: "import",
    input: { kind: "zip", file },
    exportDate,
  });
  return { send, ok, code, importZip };
}

describe("web handler", () => {
  test("import then query round trip", async () => {
    const { ok, importZip } = setup();
    const opened = await ok<{ storage: string; stats: Stats }>({ type: "open" });
    expect(opened.storage).toBe("memory");
    expect(opened.stats.imports).toEqual([]);

    const result = await ok<ImportResult>(importZip(fixtureZip()));
    expect(result.status).toBe("imported");
    expect((await ok<Stats>({ type: "stats" })).contacts).toBe(10);
    expect((await ok<WhereResult>({ type: "where" })).companies[0]?.company).toBe("Globex");
    expect(await ok<LostTouchRow[]>({ type: "lostTouch", limit: 2 })).toHaveLength(2);

    const exact = await ok<WhoAtRow[]>({ type: "whoAt", company: "Acme, Inc.", exact: true });
    expect(exact.map((r) => r.name)).toEqual(["Ada Example"]);
    const ada = await ok<ContactDetail>({ type: "contact", contactId: exact[0]?.id as number });
    expect(ada.email).toBe("ada@example.com");

    const found = await ok<SearchResult>({ type: "search", text: "acme" });
    expect(found.atCompany.map((r) => r.name)).toEqual(["Ada Example", "Ben Sample"]);
    expect(found.people).toEqual([]);
    const one = await ok<SearchResult>({ type: "search", text: "Ada Ex" });
    expect(one.people).toEqual([
      {
        id: ada.id,
        name: "Ada Example",
        profileUrl: ada.profileUrl,
        company: "Acme, Inc.",
        title: "Staff Engineer",
      },
    ]);
    expect(await ok<SearchResult>({ type: "search", text: " , " })).toMatchObject({
      atCompany: [],
    });

    await ok({ type: "destroy" });
    expect((await ok<{ stats: Stats }>({ type: "open" })).stats.contacts).toBe(0);
  });

  test("missing date returns EXPORT_DATE_REQUIRED, then succeeds with a date", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    const file = fixtureZip("my export.zip");
    expect(await code(importZip(file))).toBe("EXPORT_DATE_REQUIRED");
    expect(await code(importZip(file, "not a date"))).toBe("USAGE_ERROR");
    expect((await ok<ImportResult>(importZip(file, "2026-12-15"))).status).toBe("imported");
    expect((await ok<Stats>({ type: "stats" })).imports[0]?.exportDate).toBe("2026-12-15");
  });

  test("same export twice reports duplicate", async () => {
    const { ok, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    expect((await ok<ImportResult>(importZip(fixtureZip()))).status).toBe("duplicate");
    expect((await ok<Stats>({ type: "stats" })).imports).toHaveLength(1);
  });

  test("LinkedIn's first installment returns FIRST_INSTALLMENT and changes nothing", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    const first = toZip(
      new Map([
        ["Profile.csv", "x"],
        ["Positions.csv", "x"],
      ]),
    );
    const file = new File([new Uint8Array(first)], "Basic_LinkedInDataExport_12-22-2026.zip");
    expect(await code(importZip(file))).toBe("FIRST_INSTALLMENT");
    expect((await ok<Stats>({ type: "stats" })).contacts).toBe(0);
  });

  test("not a zip and truncated zip return ARCHIVE_ERROR", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    expect(await code(importZip(new File(["hello"], ZIP_NAME)))).toBe("ARCHIVE_ERROR");
    const cut = fixtureZip().slice(0, 400);
    expect(await code(importZip(new File([cut], ZIP_NAME)))).toBe("ARCHIVE_ERROR");
    expect((await ok<Stats>({ type: "stats" })).contacts).toBe(0);
  });

  test("sample data never appears in mine", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    expect((await ok<Stats>({ type: "stats" }, "sample")).contacts).toBeGreaterThan(100);
    expect((await ok<Stats>({ type: "stats" })).contacts).toBe(0);

    await ok(importZip(fixtureZip()));
    expect((await ok<Stats>({ type: "stats" })).contacts).toBe(10);
    expect(await code(importZip(fixtureZip()), "sample")).toBe("SAMPLE_READ_ONLY");
    await ok({ type: "destroy" }, "sample");
    expect((await ok<Stats>({ type: "stats" })).contacts).toBe(10);
  });

  test("notes, targets, backup, delete, import and restore", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const ada = async () =>
      (await ok<SearchResult>({ type: "search", text: "Ada Ex" })).people[0]?.id as number;
    const note = "<img src=x onerror=alert(1)>";
    expect(
      await ok<ContactDetail>({ type: "setNote", contactId: await ada(), strength: 5, note }),
    ).toMatchObject({ strength: 5, note });
    expect(await code({ type: "setNote", contactId: 1, strength: 6, note })).toBe("USAGE_ERROR");
    expect(await code({ type: "setNote", contactId: 1, strength: 1, note: "x".repeat(5001) })).toBe(
      "NOTE_TOO_LONG",
    );
    expect(await code({ type: "setNote", contactId: 999, strength: 1, note: "" })).toBe(
      "CONTACT_NOT_FOUND",
    );

    expect(await ok<Target | null>({ type: "findTarget", company: "Acme, Inc." })).toBeNull();
    await ok({ type: "addTarget", company: "Acme" });
    const gone = await ok<{ target: Target }>({ type: "addTarget", company: "Globex" });
    expect(await ok<boolean>({ type: "removeTarget", targetId: gone.target.id })).toBe(true);
    expect(await ok<Target>({ type: "findTarget", company: "Acme, Inc." })).toMatchObject({
      name: "Acme",
    });
    const before = await ok<TargetRow[]>({ type: "targets", today: TODAY });
    expect(before[0]?.paths[0]).toMatchObject({ name: "Ada Example", strength: 5 });

    const saved = await ok<{ text: string; people: number; roles: number; targets: number }>({
      type: "backup",
    });
    expect(saved).toMatchObject({ people: 1, roles: 0, targets: 1 });
    await ok({ type: "destroy" });
    await ok({ type: "open" });
    expect(await ok<TargetRow[]>({ type: "targets", today: TODAY })).toEqual([]);
    await ok(importZip(fixtureZip()));
    const file = new File([saved.text], "notes.json");
    expect(await ok<RestoreResult>({ type: "restore", file })).toEqual({
      restored: 1,
      kept: 0,
      rolesRestored: 0,
      rolesKept: 0,
      notFound: [],
      targetsAdded: 1,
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
    });
    expect((await ok<ContactDetail>({ type: "contact", contactId: await ada() })).note).toBe(note);

    expect(await code({ type: "restore", file: new File(["{"], "x.json") })).toBe("BACKUP_ERROR");
    const huge = { size: 60 * 1024 * 1024, text: () => Promise.reject(new Error("was read")) };
    expect(await code({ type: "restore", file: huge as unknown as File })).toBe("BACKUP_ERROR");
  });

  test("sample starts with targets, and its edits never reach the user's data", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const targets = await ok<TargetRow[]>({ type: "targets", today: TODAY }, "sample");
    expect(targets).toHaveLength(3);
    expect(targets.every((t) => t.paths.length > 0)).toBe(true);
    await ok({ type: "setNote", contactId: 1, strength: 5, note: "sample" }, "sample");
    await ok({ type: "addTarget", company: "Initech" }, "sample");
    expect(await ok<ContactDetail>({ type: "contact", contactId: 1 }, "sample")).toMatchObject({
      note: "sample",
    });
    expect(await ok<ContactDetail>({ type: "contact", contactId: 1 })).toMatchObject({
      strength: null,
      note: null,
    });
    expect(await ok<TargetRow[]>({ type: "targets", today: TODAY })).toEqual([]);
    expect(await code({ type: "restore", file: new File(["{}"], "x.json") }, "sample")).toBe(
      "SAMPLE_READ_ONLY",
    );
  });

  test("searchRole, setSearchRole and setTargetRole round trip; sample stays separate", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    expect(await ok<string | null>({ type: "searchRole" })).toBeNull();
    expect(await ok<string | null>({ type: "searchRole" }, "sample")).toBe("Product Manager");
    const sample = await ok<TargetRow[]>({ type: "targets", today: TODAY }, "sample");
    expect(sample.every((t) => t.rankedFor?.source === "search")).toBe(true);
    expect(sample.some((t) => t.paths.some((p) => p.closeness === "same"))).toBe(true);

    expect(await ok<string | null>({ type: "setSearchRole", role: " Staff  Engineer " })).toBe(
      "Staff Engineer",
    );
    const { target } = await ok<{ target: Target }>({ type: "addTarget", company: "Acme" });
    expect(
      await ok<Target>({ type: "setTargetRole", targetId: target.id, role: "Product Manager" }),
    ).toMatchObject({ name: "Acme", role: "Product Manager" });
    const [acme] = await ok<TargetRow[]>({ type: "targets", today: TODAY });
    expect(acme?.rankedFor).toEqual({ title: "Product Manager", source: "target" });
    expect(acme?.paths[0]?.reasons[0]).toMatchObject({ kind: "strength" });
    expect(
      (await ok<Target>({ type: "setTargetRole", targetId: target.id, role: "" })).role,
    ).toBeNull();
    expect(await code({ type: "setTargetRole", targetId: 999, role: "PM" })).toBe(
      "TARGET_NOT_FOUND",
    );
    expect(await code({ type: "setSearchRole", role: "&&" })).toBe("ROLE_EMPTY");
    expect(await code({ type: "setSearchRole", role: "x".repeat(201) })).toBe("ROLE_TOO_LONG");

    await ok({ type: "setSearchRole", role: "Designer" }, "sample");
    expect(await ok<string | null>({ type: "searchRole" })).toBe("Staff Engineer");
    expect(await ok<string | null>({ type: "setSearchRole", role: "" })).toBeNull();
    expect(await ok<string | null>({ type: "searchRole" }, "sample")).toBe("Designer");
  });

  test("sample works when storage is blocked", async () => {
    let opens = 0;
    const { ok } = setup({
      openMine: () => {
        opens++;
        return blocked();
      },
    });
    expect((await ok<WhereResult>({ type: "where" }, "sample")).companies.length).toBeGreaterThan(
      3,
    );
    expect((await ok<LostTouchRow[]>({ type: "lostTouch" }, "sample")).length).toBeGreaterThan(0);
    expect(opens).toBe(0);
  });

  test("blocked storage returns STORAGE_UNAVAILABLE until memory is allowed", async () => {
    const { ok, code } = setup({ openMine: (o) => (o.memory ? memory() : blocked()) });
    expect(await code({ type: "open" })).toBe("STORAGE_UNAVAILABLE");
    expect(await code({ type: "stats" })).toBe("NOT_OPEN");
    expect((await ok<{ storage: string }>({ type: "open", allowMemory: true })).storage).toBe(
      "memory",
    );
    expect((await ok<Stats>({ type: "stats" })).contacts).toBe(0);
  });

  test("unexpected errors hide their message", async () => {
    const { send } = setup({ openMine: () => Promise.reject(new Error("secret Ada Example")) });
    const r = await send({ type: "open" });
    expect(r).toMatchObject({
      ok: false,
      error: { code: "INTERNAL", message: "unexpected error" },
    });
    expect(JSON.stringify(r)).not.toContain("secret");
  });

  test("requests run in order", async () => {
    const { send, importZip } = setup({
      openMine: async () => {
        await Bun.sleep(10);
        return memory();
      },
    });
    const done: number[] = [];
    const bodies: Body[] = [
      { type: "open" },
      { type: "stats" },
      importZip(fixtureZip()),
      { type: "stats" },
    ];
    const replies = await Promise.all(
      bodies.map(async (b) => {
        const r = await send(b);
        done.push(r.id);
        return r;
      }),
    );
    expect(done).toEqual([1, 2, 3, 4]);
    const contacts = (r?: Reply) => (r?.ok ? (r.data as Stats).contacts : null);
    expect([contacts(replies[1]), contacts(replies[3])]).toEqual([0, 10]);
  });

  test("contact by id works without a profile URL and with repeated names", async () => {
    const files = new Map([
      [
        "Connections.csv",
        "First Name,Last Name,URL,Email Address,Company,Position,Connected On\n" +
          "Sam,Twin,,,Acme,Engineer,01 Jan 2020\n" +
          "Sam,Twin,,,Hooli,Designer,02 Jan 2020\n" +
          "Sam,Twin,https://www.linkedin.com/in/test-sam,,Initech,Analyst,03 Jan 2020\n",
      ],
    ]);
    const { ok, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(zipFile(files)));
    const { people } = await ok<SearchResult>({ type: "search", text: "Sam Twin" });
    expect(people).toHaveLength(3);
    const companies = await Promise.all(
      people.map(async (p) => {
        const c = await ok<ContactDetail>({ type: "contact", contactId: p.id });
        expect(c.current?.company).toBe(p.company as string);
        return c.current?.company;
      }),
    );
    expect(companies.sort()).toEqual(["Acme", "Hooli", "Initech"]);
    expect(people.filter((p) => p.profileUrl === null)).toHaveLength(2);
  });

  test("unknown contact id returns null", async () => {
    const { ok } = setup();
    await ok({ type: "open" });
    expect(await ok<ContactDetail | null>({ type: "contact", contactId: 12345 })).toBeNull();
  });

  test("thin export keeps earlier companies", async () => {
    const gen = { seed: 5, connections: 30, messages: 20 };
    const { ok, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(zipFile(generateExport(gen))));
    const before = await ok<WhereResult>({ type: "where" });
    const thin = zipFile(
      generateExport({ ...gen, thin: true }),
      "Complete_LinkedInDataExport_12-21-2026.zip",
    );
    const r = await ok<ImportResult>(importZip(thin));
    expect(r.status).toBe("imported");
    expect(r.counts.observations).toBe(0);
    expect(await ok<WhereResult>({ type: "where" })).toEqual(before);
  });

  test("setRole saves, clears with blanks, and who-at finds the person", async () => {
    const { ok, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const [ben] = await ok<WhoAtRow[]>({ type: "whoAt", company: "Acme", exact: false });
    const id = ben?.id as number;
    const saved = await ok<ContactDetail>({
      type: "setRole",
      contactId: id,
      company: "  Initrode  ",
      title: "Head of Data",
    });
    expect(saved.role).toMatchObject({ company: "Initrode", title: "Head of Data" });
    expect(saved.current).toEqual({ company: "Initrode", title: "Head of Data" });
    expect(saved.history[0]).toMatchObject({ company: "Initrode", byYou: true });
    const at = await ok<WhoAtRow[]>({ type: "whoAt", company: "Initrode" });
    expect(at.map((r) => r.id)).toEqual([id]);
    expect((await ok<Stats>({ type: "stats" })).companiesByYou).toBe(1);

    const titleOnly = await ok<ContactDetail>({
      type: "setRole",
      contactId: id,
      company: "",
      title: "Head of Data",
    });
    expect(titleOnly.role).toMatchObject({ company: null, title: "Head of Data" });
    expect(await ok<WhoAtRow[]>({ type: "whoAt", company: "Initrode" })).toEqual([]);
    const cleared = await ok<ContactDetail>({
      type: "setRole",
      contactId: id,
      company: " ",
      title: "",
    });
    expect(cleared.role).toBeNull();
    expect(cleared.history.some((h) => h.byYou)).toBe(false);
  });

  test("fillInList on a thin import ranks people and counts what's filled in", async () => {
    const gen = { seed: 203, connections: 40, messages: 150, thin: true };
    const { ok, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(zipFile(generateExport(gen), "Complete_LinkedInDataExport_12-21-2026.zip")));
    const stats = await ok<Stats>({ type: "stats" });
    expect(stats.companiesFromExports).toBe(0);

    const all = await ok<FillInList>({ type: "fillInList" });
    expect(all).toMatchObject({ total: 40, filled: 0 });
    expect(all.people).toHaveLength(40);
    const ranks = all.people.map((p) => p.strength ?? p.estimate);
    expect(ranks).toEqual([...ranks].sort((a, b) => b - a));

    const first = await ok<FillInList>({ type: "fillInList", limit: 2 });
    expect(first.people.map((p) => p.id)).toEqual(all.people.slice(0, 2).map((p) => p.id));
    for (const p of first.people) {
      await ok({ type: "setRole", contactId: p.id, company: "Acme", title: "" });
    }
    // A title alone doesn't take anyone off the list.
    const third = all.people[2]?.id as number;
    await ok({ type: "setRole", contactId: third, company: "", title: "Engineer" });

    const next = await ok<FillInList>({ type: "fillInList", limit: 2 });
    expect(next).toMatchObject({ total: 38, filled: 2 });
    expect(next.people.map((p) => p.id)).toEqual([third, all.people[3]?.id as number]);
    expect(next.people[0]?.title).toBe("Engineer");
    expect(
      (await ok<WhoAtRow[]>({ type: "whoAt", company: "Acme" })).map((r) => r.id).sort(),
    ).toEqual(first.people.map((p) => p.id).sort());
  });

  test("role edits to sample data never reach the user's data", async () => {
    const { ok, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const sample = await ok<ContactDetail>(
      { type: "setRole", contactId: 1, company: "Sample Co", title: "Tester" },
      "sample",
    );
    expect(sample.role).toMatchObject({ company: "Sample Co" });
    expect((await ok<FillInList>({ type: "fillInList" }, "sample")).filled).toBe(1);
    expect((await ok<ContactDetail>({ type: "contact", contactId: 1 })).role).toBeNull();
    expect(await ok<WhoAtRow[]>({ type: "whoAt", company: "Sample Co" })).toEqual([]);
    expect((await ok<Stats>({ type: "stats" })).companiesByYou).toBe(0);
  });

  test("setRole on an unknown contact is CONTACT_NOT_FOUND", async () => {
    const { ok, code } = setup();
    await ok({ type: "open" });
    await ok({ type: "import", input: { kind: "zip", file: fixtureZip() } });
    expect(await code({ type: "setRole", contactId: 12345, company: "Acme", title: "" })).toBe(
      "CONTACT_NOT_FOUND",
    );
    expect(await code({ type: "setRole", contactId: 1, company: "x".repeat(201), title: "" })).toBe(
      "USAGE_ERROR",
    );
  });

  test("a backup with only roles counts them, and restore brings them back", async () => {
    const { ok, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    await ok({ type: "setRole", contactId: 1, company: "Initrode", title: "Lead" });
    const saved = await ok<{ text: string; people: number; roles: number; targets: number }>({
      type: "backup",
    });
    expect(saved).toMatchObject({ people: 0, roles: 1, targets: 0 });
    await ok({ type: "destroy" });
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const file = new File([saved.text], "notes.json");
    expect(await ok<RestoreResult>({ type: "restore", file })).toMatchObject({
      rolesRestored: 1,
      rolesKept: 0,
    });
    expect((await ok<ContactDetail>({ type: "contact", contactId: 1 })).role).toMatchObject({
      company: "Initrode",
      title: "Lead",
    });
  });

  test("a failed import leaves earlier data in place", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const bad = withEdit(fixtureFiles(), "Connections.csv", "First Name", "Renamed");
    expect(await code(importZip(zipFile(bad)))).not.toBe("ok");
    expect((await ok<Stats>({ type: "stats" })).contacts).toBe(10);
  });
  test("addPerson then contact shows addedByYou; PERSON_EXISTS reply carries contactId", async () => {
    const { ok, send, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const added = await ok<{ contactId: number }>({
      type: "addPerson",
      first: "Zoë",
      last: "Ñandú",
      profileUrl: "https://www.linkedin.com/in/test-zoe/",
      howKnown: "Met at a meetup",
      company: "Hooli",
      title: "Recruiter",
    });
    const zoe = await ok<ContactDetail>({ type: "contact", contactId: added.contactId });
    expect(zoe).toMatchObject({
      name: "Zoë Ñandú",
      firstName: "Zoë",
      lastName: "Ñandú",
      addedByYou: true,
      howKnown: "Met at a meetup",
      profileUrl: "linkedin.com/in/test-zoe",
      current: { company: "Hooli", title: "Recruiter" },
    });
    const ada = (await ok<SearchResult>({ type: "search", text: "Ada Ex" })).people[0];
    const again = await send({
      type: "addPerson",
      first: "Someone",
      last: "Else",
      profileUrl: "linkedin.com/in/test-ada",
      howKnown: "",
      company: "",
      title: "",
    });
    expect(again.ok).toBe(false);
    if (again.ok) return;
    expect(again.error).toMatchObject({ code: "PERSON_EXISTS", contactId: ada?.id });
    expect(again.error.message).not.toContain("Ada");
    const blank = { type: "addPerson", howKnown: "", company: "", title: "" } as const;
    expect(
      await send({ ...blank, first: " ", last: "", profileUrl: "" }).then((r) => !r.ok && r.error),
    ).toMatchObject({ code: "NAME_REQUIRED" });
    expect(
      await send({ ...blank, first: "X", last: "", profileUrl: "example.com" }).then(
        (r) => !r.ok && r.error,
      ),
    ).toMatchObject({ code: "NOT_A_PROFILE_LINK" });
    expect((await ok<Stats>({ type: "stats" })).contacts).toBe(11);
  });

  test("the client carries PERSON_EXISTS's contactId onto AppError", async () => {
    const handle = createHandler({ openMine: memory, openSample: memory });
    const client = new Client(() => {
      const w: WorkerLike = {
        postMessage: (msg) =>
          void handle(msg as Request).then((r) => w.onmessage?.({ data: r } as MessageEvent)),
        terminate() {},
        onmessage: null,
        onerror: null,
        onmessageerror: null,
      };
      return w;
    });
    await client.request("open", "mine", {});
    await client.request("import", "mine", { input: { kind: "zip", file: fixtureZip() } });
    const person = { first: "A", last: "B", howKnown: "", company: "", title: "" };
    await client.request("addPerson", "mine", { ...person, profileUrl: "linkedin.com/in/x-1" });
    const e = await client
      .request("addPerson", "mine", { ...person, profileUrl: "linkedin.com/in/x-1" })
      .catch((err: unknown) => err);
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).code).toBe("PERSON_EXISTS");
    expect((e as AppError).contactId).toBe(11);
  });

  test("editPerson fixes a name; link on an export contact is refused", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const ada = (await ok<SearchResult>({ type: "search", text: "Ada Ex" })).people[0]
      ?.id as number;
    expect(
      await ok<ContactDetail>({ type: "editPerson", contactId: ada, first: "Adelaide" }),
    ).toMatchObject({ name: "Adelaide Example", nameByYou: true });
    expect(
      await code({ type: "editPerson", contactId: ada, profileUrl: "linkedin.com/in/other" }),
    ).toBe("ONLY_ADDED_BY_YOU");
    expect(await code({ type: "editPerson", contactId: ada, first: "", last: "" })).toBe(
      "NAME_REQUIRED",
    );
    expect(await code({ type: "editPerson", contactId: 999, first: "X" })).toBe(
      "CONTACT_NOT_FOUND",
    );
    // A newer export keeps the fixed name.
    await ok(
      importZip(
        zipFile(
          withEdit(fixtureFiles(), "Connections.csv", "Staff Engineer", "Principal Engineer"),
          "Complete_LinkedInDataExport_12-20-2026.zip",
        ),
      ),
    );
    expect((await ok<ContactDetail>({ type: "contact", contactId: ada })).name).toBe(
      "Adelaide Example",
    );
  });

  test("deletePerson removes the person and a later import skips them", async () => {
    const { ok, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const ada = (await ok<SearchResult>({ type: "search", text: "Ada Ex" })).people[0]
      ?.id as number;
    expect(await ok<{ name: string }>({ type: "deletePerson", contactId: ada })).toEqual({
      name: "Ada Example",
    });
    expect(await ok<ContactDetail | null>({ type: "contact", contactId: ada })).toBeNull();
    await ok(
      importZip(
        zipFile(
          withEdit(fixtureFiles(), "Connections.csv", "Staff Engineer", "Principal Engineer"),
          "Complete_LinkedInDataExport_12-20-2026.zip",
        ),
      ),
    );
    expect((await ok<SearchResult>({ type: "search", text: "Ada Ex" })).people).toEqual([]);
    expect((await ok<Stats>({ type: "stats" })).contacts).toBe(9);
  });

  test("mergeSuggestions, mergePeople and dismissMerge round trip", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const ada = (await ok<SearchResult>({ type: "search", text: "Ada Ex" })).people[0]
      ?.id as number;
    const ben = (await ok<SearchResult>({ type: "search", text: "Ben Sa" })).people[0]
      ?.id as number;
    const person = { howKnown: "", company: "", title: "", profileUrl: "" };
    const ada2 = (
      await ok<{ contactId: number }>({
        type: "addPerson",
        first: "Ada",
        last: "Example",
        ...person,
      })
    ).contactId;
    const ben2 = (
      await ok<{ contactId: number }>({
        type: "addPerson",
        first: "ben",
        last: "sample",
        ...person,
      })
    ).contactId;
    await ok({ type: "setNote", contactId: ada2, strength: 4, note: "From the meetup" });
    await ok({ type: "setNote", contactId: ada, strength: null, note: "Old colleague" });

    const all = await ok<MergeSuggestion[]>({ type: "mergeSuggestions" });
    expect(all.map((s) => [s.person.id, s.other.id, s.reason])).toEqual([
      [ada2, ada, "same-name"],
      [ben2, ben, "same-name"],
    ]);
    const forAda = await ok<MergeSuggestion[]>({ type: "mergeSuggestions", contactId: ada });
    expect(forAda.map((s) => s.person.id)).toEqual([ada2]);

    expect(
      await ok<{ keptId: number; name: string }>({
        type: "mergePeople",
        keepId: ada,
        otherId: ada2,
      }),
    ).toEqual({ keptId: ada, name: "Ada Example" });
    const merged = await ok<ContactDetail>({ type: "contact", contactId: ada });
    expect(merged.note).toBe("Old colleague\n\nFrom the meetup");
    expect(await ok<ContactDetail | null>({ type: "contact", contactId: ada2 })).toBeNull();

    expect(await ok({ type: "dismissMerge", aId: ben2, bId: ben })).toBeNull();
    expect(await ok<MergeSuggestion[]>({ type: "mergeSuggestions" })).toEqual([]);
    const dan = (await ok<SearchResult>({ type: "search", text: "Dan Pl" })).people[0]?.id;
    expect(await code({ type: "mergePeople", keepId: ben, otherId: dan as number })).toBe(
      "MERGE_NOT_ALLOWED",
    );
  });

  test("personRecord returns the JSON text and the name", async () => {
    const { ok, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const ada = (await ok<SearchResult>({ type: "search", text: "Ada Ex" })).people[0]
      ?.id as number;
    const r = await ok<{ text: string; name: string }>({ type: "personRecord", contactId: ada });
    expect(r.name).toBe("Ada Example");
    expect(r.text.endsWith("}\n")).toBe(true);
    const record = JSON.parse(r.text);
    expect(record).toMatchObject({
      format: "rolodex-person",
      version: 4,
      outreach: null,
      reconnectSkip: null,
      contact: { id: ada, email: "ada@example.com" },
    });
    expect(Array.isArray(record.interactions)).toBe(true);
    expect(await ok({ type: "personRecord", contactId: 999 })).toBeNull();
  });

  test("sample data: add, merge and delete stay out of the user's data", async () => {
    const { ok, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const person = { howKnown: "", company: "", title: "", profileUrl: "" };
    const { contactId } = await ok<{ contactId: number }>(
      { type: "addPerson", first: "Sample", last: "Person", ...person },
      "sample",
    );
    const twin = await ok<{ contactId: number }>(
      { type: "addPerson", first: "Sample", last: "Person", ...person },
      "sample",
    );
    expect(await ok<MergeSuggestion[]>({ type: "mergeSuggestions" }, "sample")).toHaveLength(1);
    await ok({ type: "mergePeople", keepId: contactId, otherId: twin.contactId }, "sample");
    await ok({ type: "deletePerson", contactId: 1 }, "sample");
    await ok({ type: "editPerson", contactId: 2, first: "Renamed" }, "sample");
    expect(await ok<ContactDetail | null>({ type: "contact", contactId: 1 }, "sample")).toBeNull();

    expect((await ok<Stats>({ type: "stats" })).contacts).toBe(10);
    expect((await ok<SearchResult>({ type: "search", text: "Sample Person" })).people).toEqual([]);
    expect(await ok<ContactDetail | null>({ type: "contact", contactId: 1 })).not.toBeNull();
    expect((await ok<ContactDetail>({ type: "contact", contactId: 2 })).nameByYou).toBe(false);
    expect(await ok<MergeSuggestion[]>({ type: "mergeSuggestions" })).toEqual([]);
  });

  test("backup counts hand-added people; restore reports people added and deleted", async () => {
    const { ok, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const person = { howKnown: "", company: "", title: "", profileUrl: "" };
    await ok({ type: "addPerson", first: "Jo", last: "Recruiter", ...person });
    const ben = (await ok<SearchResult>({ type: "search", text: "Ben Sa" })).people[0]
      ?.id as number;
    await ok({ type: "deletePerson", contactId: ben });
    const ada = (await ok<SearchResult>({ type: "search", text: "Ada Ex" })).people[0]
      ?.id as number;
    await ok({ type: "editPerson", contactId: ada, first: "Adelaide" });
    const saved = await ok<{ text: string; added: number; people: number }>({ type: "backup" });
    expect(saved).toMatchObject({ added: 1, people: 0 });

    await ok({ type: "destroy" });
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const file = new File([saved.text], "notes.json");
    expect(await ok<RestoreResult>({ type: "restore", file })).toMatchObject({
      peopleAdded: 1,
      peopleDeleted: 1,
      namesRestored: 1,
    });
    expect((await ok<SearchResult>({ type: "search", text: "Ben Sa" })).people).toEqual([]);
    expect((await ok<SearchResult>({ type: "search", text: "Jo Rec" })).people).toHaveLength(1);
  });

  test("dataSummary and undelete round trip", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const ben = (await ok<SearchResult>({ type: "search", text: "Ben Sample" })).people[0]
      ?.id as number;
    await ok({ type: "deletePerson", contactId: ben });
    const before = await ok<DataSummary>({ type: "dataSummary", today: "2026-12-20" });
    expect(before).toMatchObject({ contacts: 9, deletedPeople: 1, lastBackupAt: null });
    expect(before.bytes).toBeGreaterThan(0);
    const link = "https://www.linkedin.com/in/test-ben";
    expect(await ok<boolean>({ type: "undelete", profileUrl: link })).toBe(true);
    expect(
      (await ok<DataSummary>({ type: "dataSummary", today: "2026-12-20" })).deletedPeople,
    ).toBe(0);
    // A changed export: the same one again is skipped by its content hash.
    const again = withEdit(
      fixtureFiles(),
      "Connections.csv",
      "Staff Engineer",
      "Principal Engineer",
    );
    await ok(importZip(zipFile(again, "Complete_LinkedInDataExport_12-16-2026.zip")));
    expect((await ok<DataSummary>({ type: "dataSummary", today: "2026-12-20" })).contacts).toBe(10);
    expect(await ok<boolean>({ type: "undelete", profileUrl: link })).toBe(false);
    expect(await code({ type: "undelete", profileUrl: "<img src=x>" })).toBe("NOT_A_PROFILE_LINK");
  });

  test("backup reports empty and records the last backup only when not empty", async () => {
    const { ok, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    expect(await ok<{ empty: boolean }>({ type: "backup" })).toMatchObject({ empty: true });
    expect(
      (await ok<DataSummary>({ type: "dataSummary", today: "2026-12-20" })).lastBackupAt,
    ).toBeNull();
    await ok({ type: "setOutreach", contactId: 1, stage: "contacted", today: TODAY });
    expect(await ok<{ empty: boolean }>({ type: "backup" })).toMatchObject({
      empty: false,
      people: 0,
      roles: 0,
      targets: 0,
      added: 0,
    });
    expect(
      (await ok<DataSummary>({ type: "dataSummary", today: "2026-12-20" })).lastBackupAt,
    ).toMatch(/^\d{4}-/);
  });

  test("sample allows dataSummary and undelete", async () => {
    const { ok, code } = setup();
    const s = await ok<DataSummary>({ type: "dataSummary", today: "2026-12-20" }, "sample");
    expect(s.contacts).toBeGreaterThan(0);
    expect(
      await ok<boolean>(
        { type: "undelete", profileUrl: "https://www.linkedin.com/in/nobody-here" },
        "sample",
      ),
    ).toBe(false);
    expect(await code({ type: "undelete", profileUrl: "nope" }, "sample")).toBe(
      "NOT_A_PROFILE_LINK",
    );
  });

  test("companyCandidates, findNames and setCompanyFor round trip", async () => {
    const { ok, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const { company, candidates } = await ok<{ company: string; candidates: CompanyCandidate[] }>({
      type: "companyCandidates",
      company: " Initech ",
    });
    expect(company).toBe("Initech");
    expect(candidates.length).toBe(8);
    const found = await ok<NameMatches>({
      type: "findNames",
      text: "• 1st\nView Gail Mock’s profile\nMessage\nEve Demo (She/Her)\nnobody here",
    });
    expect(found.shared).toEqual([]);
    const names = found.ids.map((id) => candidates.find((c) => c.id === id)?.name);
    expect(names).toEqual(["Gail Mock", "Eve Demo"]);
    expect(await ok({ type: "setCompanyFor", company: "Initech", contactIds: found.ids })).toEqual({
      company: "Initech",
      saved: 2,
    });
    const here = await ok<WhoAtRow[]>({ type: "whoAt", company: "Initech", exact: true });
    expect(here.map((r) => r.name).sort()).toEqual(["Dan Placeholder", "Eve Demo", "Gail Mock"]);
  });

  test("sample allows companyCandidates, findNames and setCompanyFor, in memory", async () => {
    const { ok } = setup();
    const { candidates } = await ok<{ candidates: CompanyCandidate[] }>(
      { type: "companyCandidates", company: "Acme" },
      "sample",
    );
    const count = new Map<string, number>();
    for (const c of candidates) count.set(c.name, (count.get(c.name) ?? 0) + 1);
    const picked = candidates.filter((c) => count.get(c.name) === 1).slice(0, 3);
    expect(picked).toHaveLength(3);
    const found = await ok<NameMatches>(
      { type: "findNames", text: picked.map((c) => `${c.name}\nMessage`).join("\n") },
      "sample",
    );
    expect(found).toEqual({ ids: picked.map((c) => c.id), shared: [] });
    const saved = await ok<{ saved: number }>(
      { type: "setCompanyFor", company: "Acme", contactIds: found.ids },
      "sample",
    );
    expect(saved.saved).toBe(3);
    const here = await ok<WhoAtRow[]>({ type: "whoAt", company: "Acme", exact: true }, "sample");
    expect(here.length).toBeGreaterThanOrEqual(saved.saved);
  });

  test("a too-long paste gives PASTE_TOO_LARGE", async () => {
    const { ok, code } = setup();
    await ok({ type: "open" });
    expect(await code({ type: "findNames", text: "a ".repeat(MAX_PASTE_CHARS) })).toBe(
      "PASTE_TOO_LARGE",
    );
    expect(await code({ type: "companyCandidates", company: "  " })).toBe("USAGE_ERROR");
  });
});

/** A Worker stand-in running the real handler, or failing on demand. */
class FakeWorker implements WorkerLike {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  onmessageerror: ((e: MessageEvent) => void) | null = null;
  terminated = false;
  private readonly handle: ReturnType<typeof createHandler>;

  constructor(openMine: () => Promise<BrowserDb>) {
    this.handle = createHandler({ openMine, openSample: memory });
  }
  postMessage(msg: unknown): void {
    void this.handle(msg as Request).then((data) =>
      this.onmessage?.({ data } as unknown as MessageEvent),
    );
  }
  terminate(): void {
    this.terminated = true;
  }
}

describe("web client", () => {
  test("applications round trip: add, change, link, list, report, remove; errors by code", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const [ada] = await ok<WhoAtRow[]>({ type: "whoAt", company: "Acme, Inc.", exact: true });
    const contactId = ada?.id as number;
    const add = {
      company: "Acme",
      jobTitle: "Analyst",
      appliedOn: "",
      channel: "direct",
      today: TODAY,
    };
    expect(await code({ type: "addApplication", ...add, company: " " })).toBe("COMPANY_REQUIRED");
    expect(await code({ type: "addApplication", ...add, channel: "fax" })).toBe("BAD_CHANNEL");
    const app = await ok<Application>({ type: "addApplication", ...add });
    expect(app).toMatchObject({
      company: "Acme",
      appliedOn: TODAY,
      stage: "applied",
      channel: "direct",
    });

    const linked = await ok<Application>({
      type: "linkApplicationPerson",
      applicationId: app.id,
      contactId,
      part: "referrer",
    });
    expect(linked.people.map((p) => [p.name, p.part])).toEqual([["Ada Example", "referrer"]]);
    expect(
      await code({ type: "linkApplicationPerson", applicationId: app.id, contactId, part: "x" }),
    ).toBe("BAD_PART");
    const moved = await ok<Application>({
      type: "setApplication",
      applicationId: app.id,
      stage: "interview",
      on: "2026-12-20",
      channel: "referral",
      today: TODAY,
    });
    expect(moved).toMatchObject({ stage: "interview", stageOn: "2026-12-20", channel: "referral" });
    expect(
      await code({ type: "setApplication", applicationId: app.id, stage: "x", today: TODAY }),
    ).toBe("BAD_APPLICATION_STAGE");
    expect(
      await code({ type: "setApplication", applicationId: 999, stage: "offer", today: TODAY }),
    ).toBe("NO_APPLICATION");

    const all = await ok<{ list: ApplicationList; report: ChannelReport[] }>({
      type: "applications",
    });
    expect(all.list).toMatchObject({ total: 1, open: 1 });
    expect(all.report).toEqual([
      { channel: "referral", applications: 1, screening: 1, interview: 1, offer: 0 },
    ]);
    expect(
      (await ok<ApplicationRow[]>({ type: "applicationsFor", contactId })).map((a) => a.id),
    ).toEqual([app.id]);
    expect((await ok<DataSummary>({ type: "dataSummary", today: "2026-12-20" })).applications).toBe(
      1,
    );

    const unlinked = await ok<Application>({
      type: "unlinkApplicationPerson",
      applicationId: app.id,
      contactId,
    });
    expect(unlinked.people).toEqual([]);
    expect(await ok({ type: "removeApplication", applicationId: app.id })).toBe(true);
    expect(await ok({ type: "application", applicationId: app.id })).toBeNull();

    // The sample keeps its own applications, in memory.
    await ok({ type: "addApplication", ...add }, "sample");
    expect((await ok<{ list: ApplicationList }>({ type: "applications" })).list.total).toBe(0);
  });

  test("outreach, setOutreach, clearOutreach, pitch and draft round trip; sample seeded and separate", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    const [ada] = await ok<WhoAtRow[]>({ type: "whoAt", company: "Acme, Inc.", exact: true });
    const contactId = ada?.id as number;
    expect(await ok<OutreachList>({ type: "outreach", today: TODAY })).toMatchObject({
      total: 0,
      due: 0,
    });
    expect(await code({ type: "setOutreach", contactId, followUpOn: null, today: TODAY })).toBe(
      "NO_OUTREACH",
    );
    expect(await code({ type: "setOutreach", contactId, stage: "x", today: TODAY })).toBe(
      "BAD_STAGE",
    );
    expect(
      await code({ type: "setOutreach", contactId, stage: "contacted", on: "x", today: TODAY }),
    ).toBe("BAD_DATE");
    const saved = await ok<ContactDetail>({
      type: "setOutreach",
      contactId,
      stage: "contacted",
      on: "2026-12-14",
      today: TODAY,
    });
    expect(saved.outreach).toMatchObject({
      stage: "contacted",
      company: "Acme, Inc.",
      followUpOn: "2026-12-21",
    });
    const list = await ok<OutreachList>({ type: "outreach", today: TODAY, dueOnly: true });
    expect(list.people.map((p) => [p.name, p.due])).toEqual([["Ada Example", true]]);
    await ok({ type: "addTarget", company: "Acme" });
    const [target] = await ok<TargetRow[]>({ type: "targets", today: TODAY });
    expect(target?.paths[0]?.outreach).toEqual({
      stage: "contacted",
      followUpOn: "2026-12-21",
      due: true,
    });

    expect(await ok({ type: "pitch" })).toBeNull();
    expect(await ok({ type: "setPitch", pitch: "  I lead   teams. " })).toBe("I lead teams.");
    expect(await code({ type: "setPitch", pitch: "x".repeat(501) })).toBe("PITCH_TOO_LONG");
    const draft = await ok<Draft>({ type: "draft", contactId });
    expect(draft.message).toStartWith("Hi Ada,");
    expect(draft.missing).toEqual(["role"]);
    expect(await ok({ type: "draft", contactId: 9999 })).toBeNull();

    const backup = await ok<{ text: string }>({ type: "backup" });
    expect(JSON.parse(backup.text).outreach).toHaveLength(1);
    const cleared = await ok<ContactDetail>({ type: "clearOutreach", contactId });
    expect(cleared.outreach).toBeNull();
    const restored = await ok<RestoreResult>({
      type: "restore",
      file: new File([backup.text], "notes.json"),
    });
    expect(restored).toMatchObject({ outreachRestored: 1, pitchRestored: false });

    // The sample has a pitch and three people at sample targets: one due, one replied, one meeting.
    const today = localDay(new Date());
    const sample = await ok<OutreachList>({ type: "outreach", today }, "sample");
    expect(sample.total).toBe(3);
    expect(sample.due).toBe(1);
    expect(sample.byStage).toMatchObject({ contacted: 1, replied: 1, meeting: 1 });
    expect(await ok<string>({ type: "pitch" }, "sample")).toContain("product manager");
    const someone = sample.people[0]?.id as number;
    await ok({ type: "setOutreach", contactId: someone, stage: "closed", today }, "sample");
    await ok({ type: "setPitch", pitch: "" }, "sample");
    expect((await ok<OutreachList>({ type: "outreach", today: TODAY })).total).toBe(1);
    expect(await ok({ type: "pitch" })).toBe("I lead teams.");
  });

  test("reconnect, skipReconnect and unskipAllReconnect round trip; sample has reasons and stays separate", async () => {
    const { ok, code, importZip } = setup();
    await ok({ type: "open" });
    await ok(importZip(fixtureZip()));
    await ok({ type: "addTarget", company: "Globex" });
    const list = await ok<ReconnectList>({ type: "reconnect", today: TODAY });
    expect(list).toMatchObject({ today: TODAY, skipped: 0, more: 0 });
    const eve = list.people.find((p) => p.name === "Eve Demo");
    expect(eve?.reasons).toEqual([{ kind: "target_current", company: "Globex" }]);
    const id = eve?.id as number;
    expect(await ok({ type: "skipReconnect", contactId: id, today: TODAY })).toEqual({
      untilDay: "2026-12-28",
    });
    const after = await ok<ReconnectList>({ type: "reconnect", today: TODAY });
    expect(after.people.map((p) => p.id)).not.toContain(id);
    expect(after.skipped).toBe(1);
    expect((await ok<DataSummary>({ type: "dataSummary", today: TODAY })).reconnectSkips).toBe(1);
    expect(await ok({ type: "skipReconnect", contactId: id, today: TODAY, undo: true })).toEqual({
      untilDay: null,
    });
    await ok({ type: "skipReconnect", contactId: id, today: TODAY });
    expect(await ok({ type: "unskipAllReconnect", today: TODAY })).toBe(1);
    expect((await ok<ReconnectList>({ type: "reconnect", today: TODAY })).skipped).toBe(0);
    expect(await code({ type: "skipReconnect", contactId: 9999, today: TODAY })).toBe(
      "CONTACT_NOT_FOUND",
    );
    expect(await code({ type: "reconnect", today: "2026-02-30" })).toBe("BAD_DATE");
    expect(await ok<ReconnectList>({ type: "reconnect", today: TODAY, limit: 1 })).toMatchObject({
      people: { length: 1 },
    });

    // The sample has targets, so someone has a reason; skipping there stays in the sample.
    const today = localDay(new Date());
    const sample = await ok<ReconnectList>({ type: "reconnect", today }, "sample");
    expect(sample.people.length).toBeGreaterThan(0);
    const first = sample.people[0]?.id as number;
    await ok({ type: "skipReconnect", contactId: first, today }, "sample");
    expect((await ok<ReconnectList>({ type: "reconnect", today }, "sample")).skipped).toBe(1);
    expect((await ok<ReconnectList>({ type: "reconnect", today: TODAY })).skipped).toBe(0);
  });

  test("open retries with a new Worker while the lock is held", async () => {
    const workers: FakeWorker[] = [];
    const client = new Client(() => {
      const w = new FakeWorker(workers.length < 2 ? blocked : memory);
      workers.push(w);
      return w;
    }, 1);
    expect((await client.openMine()).stats.contacts).toBe(0);
    expect(workers.map((w) => w.terminated)).toEqual([true, true, false]);
  });

  test("open gives up after three retries", async () => {
    let made = 0;
    const client = new Client(() => {
      made++;
      return new FakeWorker(blocked);
    }, 1);
    await expect(client.openMine()).rejects.toMatchObject({ code: "STORAGE_UNAVAILABLE" });
    expect(made).toBe(4);
  });

  test("a Worker failure rejects every pending request, then a new Worker starts", async () => {
    const workers: FakeWorker[] = [];
    const client = new Client(() => {
      const w = new FakeWorker(memory);
      workers.push(w);
      return w;
    });
    const pending = [client.request("stats", "sample", {}), client.request("where", "sample", {})];
    const settled = Promise.allSettled(pending);
    workers[0]?.onerror?.({} as ErrorEvent);
    for (const r of await settled) {
      expect(r.status).toBe("rejected");
      const reason = (r as PromiseRejectedResult).reason;
      expect(reason).toBeInstanceOf(AppError);
      expect(reason.code).toBe("WORKER_FAILED");
    }
    expect((await client.request("stats", "sample", {})).contacts).toBeGreaterThan(0);
    expect(workers).toHaveLength(2);
  });
});
