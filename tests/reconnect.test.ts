import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  addApplication,
  addDays,
  addPerson,
  addTarget,
  ContactNotFoundError,
  type ExportSource,
  importExport,
  MAX_RECONNECT,
  putReconnectSkip,
  type ReconnectList,
  type RolodexError,
  reconnectList,
  type SqlDatabase,
  setApplication,
  setNote,
  setOutreach,
  setRole,
  skipReconnect,
  UsageError,
  unskipAllReconnect,
  unskipReconnect,
} from "../src/core/index";
import { cleanup, freshDb } from "./helpers";

// A Monday in the last week of the year, so the anniversary window crosses into January.
const TODAY = "2026-12-28";
const NOW = new Date(`${TODAY}T12:00:00Z`);
const ago = (n: number, from = TODAY) => addDays(from, -n);
const SELF = "https://www.linkedin.com/in/test-self";

/** A synthetic person: every name in this file is unique. */
interface P {
  first: string;
  last: string;
  company?: string;
  title?: string;
  /** `YYYY-MM-DD`; by default a June day, far from any anniversary window used here. */
  connected?: string;
  /** Days with one incoming message each. */
  talks?: string[];
}

const slug = (p: P) => `test-${p.first}-${p.last}`.toLowerCase();
const url = (p: P) => `https://www.linkedin.com/in/${slug(p)}`;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const linkedInDay = (d: string) =>
  `${d.slice(8)} ${MON[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const csv = (rows: string[][]) =>
  rows.map((r) => r.map((c) => `"${c.replaceAll('"', '""')}"`).join(",")).join("\n");

let exports = 0;
/** A synthetic export of these people, dated `exportDate`. */
function exportOf(people: P[], exportDate = ago(200)): ExportSource {
  const enc = (s: string) => new TextEncoder().encode(s);
  const connections = csv([
    ["First Name", "Last Name", "URL", "Email Address", "Company", "Position", "Connected On"],
    ...people.map((p) => [
      p.first,
      p.last,
      url(p),
      "",
      p.company ?? "",
      p.title ?? "",
      linkedInDay(p.connected ?? "2020-06-15"),
    ]),
  ]);
  const head = [
    "CONVERSATION ID",
    "CONVERSATION TITLE",
    "FROM",
    "SENDER PROFILE URL",
    "TO",
    "RECIPIENT PROFILE URLS",
    "DATE",
    "SUBJECT",
    "CONTENT",
    "FOLDER",
    "ATTACHMENTS",
  ];
  const messages = people.flatMap((p) =>
    (p.talks ?? []).flatMap((day, i) => [
      // One each way, so the user's own link is plain to the importer.
      [
        `c-${slug(p)}-${i}`,
        "",
        `${p.first} ${p.last}`,
        url(p),
        "Test Self",
        SELF,
        `${day} 10:00:00 UTC`,
        "",
        "",
        "INBOX",
        "",
      ],
    ]),
  );
  messages.push([
    "c-self",
    "",
    "Test Self",
    SELF,
    "Nobody Here",
    "https://www.linkedin.com/in/test-nobody-here",
    `${ago(400)} 10:00:00 UTC`,
    "",
    "",
    "INBOX",
    "",
  ]);
  exports++;
  return {
    files: new Map([
      ["Connections.csv", enc(`${connections}\n`)],
      ["messages.csv", enc(`${csv([head, ...messages])}\n`)],
    ]),
    exportDate,
    kind: "complete",
    sha256: `reconnect-test-${exports}`,
    sourceName: `export-${exports}.zip`,
  };
}

let db: SqlDatabase;
beforeEach(() => {
  db = freshDb().db;
});
afterEach(cleanup);

const load = (people: P[], exportDate?: string) =>
  importExport(db, exportOf(people, exportDate), NOW);
const list = (opts: { today?: string; limit?: number } = {}): ReconnectList =>
  reconnectList(db, { today: opts.today ?? TODAY, limit: opts.limit });
const names = (l: ReconnectList = list()) => l.people.map((p) => p.name);
const idOf = (p: P) =>
  (
    db.get<{ id: number }>("SELECT id FROM contacts WHERE first_name = $f AND last_name = $l", {
      f: p.first,
      l: p.last,
    }) as {
      id: number;
    }
  ).id;
const reasonsOf = (p: P, l: ReconnectList = list()) =>
  l.people.find((r) => r.name === `${p.first} ${p.last}`)?.reasons;
const often = (lastDaysAgo: number) => [
  ago(lastDaysAgo + 200),
  ago(lastDaysAgo + 100),
  ago(lastDaysAgo),
];

describe("reasons", () => {
  test("works at a target now", () => {
    const ann = { first: "Annika", last: "Targetson", company: "Acme Robotics" };
    load([ann]);
    expect(names()).toEqual([]);
    addTarget(db, "Acme", NOW);
    expect(reasonsOf(ann)).toEqual([{ kind: "target_current", company: "Acme Robotics" }]);
  });

  test("worked at a target before", () => {
    const bo = { first: "Bodil", last: "Formerly", company: "Acme" };
    load([bo], ago(300));
    load([{ ...bo, company: "Globex" }], ago(200));
    addTarget(db, "Acme", NOW);
    expect(reasonsOf(bo)).toEqual([{ kind: "target_former", company: "Acme" }]);
  });

  test("changed jobs: a new company first seen 30 days ago counts, 120 days ago doesn't", () => {
    const cy = { first: "Cyprian", last: "Mover", company: "Initech" };
    const dag = { first: "Dagny", last: "Settled", company: "Initech" };
    load([cy, dag], ago(300));
    load([{ ...dag, company: "Hooli" }], ago(120));
    load(
      [
        { ...cy, company: "Hooli" },
        { ...dag, company: "Hooli" },
      ],
      ago(30),
    );
    expect(reasonsOf(cy)).toEqual([{ kind: "job_change", company: "Hooli" }]);
    expect(names()).toEqual(["Cyprian Mover"]);
  });

  test("a title change at the same company is no job change", () => {
    const ezra = { first: "Ezra", last: "Promoted", company: "Initech", title: "Engineer" };
    load([ezra], ago(300));
    load([{ ...ezra, title: "Staff Engineer" }], ago(30));
    expect(names()).toEqual([]);
  });

  test("a company entered by hand that differs from the export counts as a job change", () => {
    const fia = { first: "Fia", last: "Handentered", company: "Initech" };
    load([fia], ago(300));
    setRole(db, idOf(fia), { company: "Umbrella" }, new Date(`${ago(10)}T12:00:00Z`));
    expect(reasonsOf(fia)).toEqual([{ kind: "job_change", company: "Umbrella" }]);
  });

  test("connection anniversary this week, across the year end", () => {
    const gus = { first: "Gustav", last: "Decemberly", connected: "2021-12-30" };
    const hen = { first: "Henrike", last: "Januarine", connected: "2022-01-03" };
    const ida = { first: "Ida", last: "Toolate", connected: "2022-01-04" };
    load([gus, hen, ida]);
    expect(reasonsOf(gus)).toEqual([{ kind: "anniversary", years: 5, day: "2026-12-30" }]);
    expect(reasonsOf(hen)).toEqual([{ kind: "anniversary", years: 5, day: "2027-01-03" }]);
    expect(reasonsOf(ida)).toBeUndefined();
  });

  test("a 29 February connection counts on 28 February in other years, once in leap years", () => {
    const jem = { first: "Jemima", last: "Leapling", connected: "2024-02-29" };
    load([jem]);
    expect(reasonsOf(jem, list({ today: "2027-02-25" }))).toEqual([
      { kind: "anniversary", years: 3, day: "2027-02-28" },
    ]);
    expect(reasonsOf(jem, list({ today: "2028-02-25" }))).toEqual([
      { kind: "anniversary", years: 4, day: "2028-02-29" },
    ]);
    expect(reasonsOf(jem, list({ today: "2027-03-01" }))).toBeUndefined();
  });

  test("connected less than a year ago is no anniversary", () => {
    load([{ first: "Kasimir", last: "Newcomer", connected: "2026-12-30" }]);
    expect(names()).toEqual([]);
  });

  test("used to talk often: three or more interactions, the last 90+ days ago", () => {
    const lou = { first: "Louisa", last: "Chatty", talks: often(100) };
    const mo = { first: "Mortimer", last: "Twice", talks: [ago(300), ago(100)] };
    load([lou, mo]);
    expect(reasonsOf(lou)).toEqual([{ kind: "lost_touch" }]);
    const row = list().people[0];
    expect(row).toMatchObject({
      daysSince: 100,
      interactions: 3,
      lastInteraction: `${ago(100)}T10:00:00Z`,
    });
    expect(names()).toEqual(["Louisa Chatty"]);
  });

  test("several reasons are listed strongest first", () => {
    const nel = {
      first: "Nelleke",
      last: "Manyreasons",
      company: "Acme",
      connected: "2019-12-31",
      talks: often(150),
    };
    load([nel]);
    addTarget(db, "Acme", NOW);
    expect(reasonsOf(nel)).toEqual([
      { kind: "target_current", company: "Acme" },
      { kind: "anniversary", years: 7, day: "2026-12-31" },
      { kind: "lost_touch" },
    ]);
  });
});

describe("who can appear", () => {
  test("talked to 89 days ago: not listed; 90 days ago: listed", () => {
    load([
      { first: "Ottilie", last: "Eightynine", talks: often(89) },
      { first: "Pankraz", last: "Ninety", talks: often(90) },
    ]);
    expect(names()).toEqual(["Pankraz Ninety"]);
  });

  test("no reason, not listed, even after a year with no contact", () => {
    load([
      { first: "Quirin", last: "Quiet", talks: [ago(400)] },
      { first: "Rosalind", last: "Never" },
    ]);
    expect(list()).toEqual({ today: TODAY, people: [], skipped: 0, more: 0 });
  });

  test("outreach, an open application and an active skip leave people out", () => {
    const people = ["Sybille", "Theodor", "Ulla", "Vinzenz", "Wanda", "Xaver"].map((first) => ({
      first,
      last: "Excluded",
      talks: often(120),
    }));
    load(people);
    const [out, open, closed, skipped, expired, kept] = people.map(idOf) as number[];
    setOutreach(db, out as number, { stage: "contacted" }, NOW, TODAY);
    addApplication(
      db,
      { company: "Acme", people: [{ contactId: open as number, part: "referrer" }] },
      NOW,
      TODAY,
    );
    const app = addApplication(
      db,
      { company: "Globex", people: [{ contactId: closed as number, part: "contact" }] },
      NOW,
      TODAY,
    );
    setApplication(db, app.id, { stage: "rejected" }, NOW, TODAY);
    skipReconnect(db, skipped as number, TODAY);
    skipReconnect(db, expired as number, ago(7)); // until today: shows again today
    expect(kept).toBeGreaterThan(0);
    expect(names().sort()).toEqual(["Ulla Excluded", "Wanda Excluded", "Xaver Excluded"]);
    expect(list().skipped).toBe(1);
  });

  test("people added by hand can appear; contacts who aren't connections can't", () => {
    load([{ first: "Yannick", last: "Connected", talks: often(120) }]);
    addPerson(db, { first: "Zelda", last: "Byhand", company: "Acme" }, NOW);
    addTarget(db, "Acme", NOW);
    expect(names()).toEqual(["Zelda Byhand", "Yannick Connected"]);
    // The other side of the user's own message is a contact, not a connection.
    expect(
      db.get("SELECT 1 AS x FROM contacts WHERE profile_url LIKE '%nobody-here'"),
    ).toBeTruthy();
    expect(names()).not.toContain("Nobody Here");
  });
});

describe("order and limit", () => {
  test("by reason, then strength over estimate, then days since, then name", () => {
    const people: P[] = [
      { first: "Amalia", last: "Order", talks: often(100) },
      { first: "Benedikt", last: "Order", talks: often(300) },
      { first: "Cosima", last: "Order", talks: often(200) },
      { first: "Dietlinde", last: "Order", talks: often(200) },
      { first: "Emeric", last: "Order", connected: "2018-12-29" },
      { first: "Florentin", last: "Order", connected: "2018-12-29", talks: [ago(500)] },
    ];
    load(people);
    setNote(db, idOf(people[0] as P), { strength: 5 }, NOW);
    expect(names()).toEqual([
      // anniversary: never talked to (estimate 1, no days) after talked to once (estimate 2)
      "Florentin Order",
      "Emeric Order",
      // lost touch: strength 5 first, then the most days since, then name
      "Amalia Order",
      "Benedikt Order",
      "Cosima Order",
      "Dietlinde Order",
    ]);
  });

  test("never contacted sorts after anyone with a number, at the same reason and strength", () => {
    load([
      { first: "Gottfried", last: "Nodays", company: "Acme" },
      { first: "Hedwig", last: "Somedays", company: "Acme", talks: [ago(2000)] },
    ]);
    addTarget(db, "Acme", NOW);
    // Same strength (both estimates would differ; give both the user's own).
    setNote(db, idOf({ first: "Gottfried", last: "Nodays" }), { strength: 3 }, NOW);
    setNote(db, idOf({ first: "Hedwig", last: "Somedays" }), { strength: 3 }, NOW);
    expect(names()).toEqual(["Hedwig Somedays", "Gottfried Nodays"]);
    expect(list().people[1]?.daysSince).toBeNull();
  });

  test("7 by default, at most 25, and `more` counts the rest", () => {
    load(
      Array.from({ length: 30 }, (_, i) => ({
        first: `Person${String(i).padStart(2, "0")}`,
        last: "Many",
        talks: often(100 + i),
      })),
    );
    const def = list();
    expect(def.people).toHaveLength(7);
    expect(def.more).toBe(23);
    const max = list({ limit: 100 });
    expect(max.people).toHaveLength(MAX_RECONNECT);
    expect(max.more).toBe(5);
    expect(list({ limit: 0 }).people).toHaveLength(1);
  });
});

describe("skip this week", () => {
  test("skip hides for 7 days, unskip brings them back", () => {
    const ivo = { first: "Ivo", last: "Skippable", talks: often(100) };
    load([ivo]);
    const id = idOf(ivo);
    expect(skipReconnect(db, id, TODAY)).toEqual({ skippedOn: TODAY, untilDay: "2027-01-04" });
    expect(list()).toMatchObject({ people: [], skipped: 1 });
    expect(list({ today: "2027-01-03" }).people).toHaveLength(0);
    expect(names(list({ today: "2027-01-04" }))).toEqual(["Ivo Skippable"]);
    expect(unskipReconnect(db, id)).toBe(true);
    expect(unskipReconnect(db, id)).toBe(false);
    expect(names()).toEqual(["Ivo Skippable"]);
  });

  test("unskipAll undoes every skip and counts the active ones", () => {
    const people = ["Jutta", "Konrad"].map((first) => ({
      first,
      last: "Unskipped",
      talks: often(100),
    }));
    load(people);
    skipReconnect(db, idOf(people[0] as P), TODAY);
    skipReconnect(db, idOf(people[1] as P), ago(30));
    expect(unskipAllReconnect(db, TODAY)).toBe(1);
    expect(names()).toHaveLength(2);
  });

  test("putReconnectSkip works inside a transaction", () => {
    const lia = { first: "Lia", last: "Intransaction", talks: often(100) };
    load([lia]);
    db.transaction(() =>
      putReconnectSkip(db, idOf(lia), { skippedOn: TODAY, untilDay: addDays(TODAY, 7) }),
    );
    expect(list().skipped).toBe(1);
  });

  test("skipping an unknown id is CONTACT_NOT_FOUND with the id, and no name", () => {
    load([{ first: "Magnus", last: "Secretname", talks: often(100) }]);
    try {
      skipReconnect(db, 9999, TODAY);
      throw new Error("accepted");
    } catch (e) {
      expect(e).toBeInstanceOf(ContactNotFoundError);
      expect((e as RolodexError).code).toBe("CONTACT_NOT_FOUND");
      expect((e as ContactNotFoundError).contactId).toBe(9999);
      expect((e as Error).message).not.toContain("Secretname");
    }
  });

  test("a bad day is BAD_DATE", () => {
    expect(() => list({ today: "2026-02-30" })).toThrow(UsageError);
    load([{ first: "Nora", last: "Baddate", talks: often(100) }]);
    expect(() => skipReconnect(db, idOf({ first: "Nora", last: "Baddate" }), "soon")).toThrow(
      UsageError,
    );
  });
});

test("reconnectList writes nothing", () => {
  load([{ first: "Oswin", last: "Readonly", talks: often(100) }]);
  skipReconnect(db, idOf({ first: "Oswin", last: "Readonly" }), ago(30)); // expired, not swept
  const changes = () => (db.get<{ n: number }>("SELECT total_changes() AS n") as { n: number }).n;
  const before = changes();
  list();
  list({ limit: 25 });
  expect(changes()).toBe(before);
  expect(
    (db.get<{ n: number }>("SELECT COUNT(*) AS n FROM reconnect_skips") as { n: number }).n,
  ).toBe(1);
});
