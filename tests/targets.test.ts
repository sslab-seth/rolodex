import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  addPerson,
  addTarget,
  findTarget,
  getSearchRole,
  importExport,
  listTargets,
  openExportBytes,
  removeTarget,
  type SqlDatabase,
  setNote,
  setOutreach,
  setSearchRole,
  setTargetRole,
  targetMatches,
  UsageError,
} from "../src/core/index";
import { SELF_URL, toZip } from "../src/sample/generate";
import { cleanup, freshDb } from "./helpers";

const NOW = new Date("2026-12-17T12:00:00Z");
let db: SqlDatabase;
beforeEach(() => {
  db = freshDb().db;
});
afterEach(cleanup);

type Message = [dir: "in" | "out", date: string];
interface Person {
  name: string;
  company: string;
  /** Default "Engineer"; blank for none. */
  title?: string;
  messages?: Message[];
}

async function load(people: Person[], exportDate = "2026-12-15") {
  const conn = ["First Name,Last Name,URL,Email Address,Company,Position,Connected On"];
  const msg = ["CONVERSATION ID,FROM,SENDER PROFILE URL,TO,RECIPIENT PROFILE URLS,DATE,FOLDER"];
  for (const p of people) {
    const url = `https://www.linkedin.com/in/test-${p.name.toLowerCase()}`;
    conn.push(`${p.name},Test,${url},,"${p.company}","${p.title ?? "Engineer"}",01 Jan 2020`);
    for (const [dir, date] of p.messages ?? []) {
      const [from, to] = dir === "out" ? [SELF_URL, url] : [url, SELF_URL];
      msg.push(`c-${p.name},x,${from},y,${to},${date} 10:00:00 UTC,INBOX`);
    }
  }
  const inv =
    "From,To,Sent At,Message,Direction,inviterProfileUrl,inviteeProfileUrl\n" +
    `Test Self,Zed,"1/2/20, 10:00 AM",,OUTGOING,${SELF_URL},https://www.linkedin.com/in/test-zed\n`;
  const files = new Map([
    ["Connections.csv", `${conn.join("\n")}\n`],
    ["messages.csv", `${msg.join("\n")}\n`],
    ["Invitations.csv", inv],
  ]);
  importExport(db, await openExportBytes(toZip(files), "x.zip", { exportDate }), NOW);
}

const idOf = (first: string) =>
  db.get<{ id: number }>("SELECT id FROM contacts WHERE first_name = $f", { f: first })
    ?.id as number;
const order = () => listTargets(db, { now: NOW })[0]?.paths.map((p) => p.name.replace(" Test", ""));

test("matches the same name or whole words, never typos", () => {
  expect(targetMatches("apple", "apple")).toBe(true);
  expect(targetMatches("apple", "apple retail")).toBe(true);
  expect(targetMatches("bank america", "bank of america")).toBe(true);
  expect(targetMatches("target", "target media")).toBe(true);
  expect(targetMatches("apple", "ample")).toBe(false);
  expect(targetMatches("stripe", "strive")).toBe(false);
  expect(targetMatches("apple retail", "apple")).toBe(false);
  expect(targetMatches("app", "apple")).toBe(false);
});

test("a target lists only matching companies, with the name as exported", async () => {
  await load([
    { name: "Ann", company: "Ample" },
    { name: "Bob", company: "Apple, Inc." },
    { name: "Cat", company: "Apple Retail" },
  ]);
  addTarget(db, "apple", NOW);
  const [t] = listTargets(db, { now: NOW });
  expect(t?.paths.map((p) => p.company).sort()).toEqual(["Apple Retail", "Apple, Inc."]);
});

describe("ranking", () => {
  test("own strength beats the estimate, and a tie goes to more interactions", async () => {
    await load([
      { name: "None", company: "Acme" },
      { name: "Few", company: "Acme", messages: [["in", "2026-11-01"]] },
      {
        name: "Many",
        company: "Acme",
        messages: [
          ["in", "2026-06-01"],
          ["in", "2026-07-01"],
        ],
      },
    ]);
    addTarget(db, "Acme", NOW);
    expect(order()).toEqual(["Many", "Few", "None"]); // 3, 3, 1
    setNote(db, idOf("None"), { strength: 5 }, NOW);
    setNote(db, idOf("Many"), { strength: 1 }, NOW);
    expect(order()).toEqual(["None", "Few", "Many"]);
  });

  test("former counts one lower, and loses a tie to current", async () => {
    await load([
      { name: "Gone", company: "Acme" },
      { name: "Here", company: "Acme" },
    ]);
    await load(
      [
        { name: "Gone", company: "Hooli" },
        { name: "Here", company: "Acme" },
      ],
      "2026-12-16",
    );
    addTarget(db, "Acme", NOW);
    setNote(db, idOf("Gone"), { strength: 4 }, NOW);
    setNote(db, idOf("Here"), { strength: 3 }, NOW);
    expect(order()).toEqual(["Here", "Gone"]); // 3 against 4 - 1
    setNote(db, idOf("Gone"), { strength: 5 }, NOW);
    expect(order()).toEqual(["Gone", "Here"]);
    expect(listTargets(db)[0]?.paths[0]).toMatchObject({ status: "former", company: "Acme" });
  });

  test("equal interactions go to the latest contact", async () => {
    await load([
      { name: "Old", company: "Acme", messages: [["in", "2026-03-01"]] },
      { name: "New", company: "Acme", messages: [["in", "2026-09-01"]] },
    ]);
    addTarget(db, "Acme", NOW);
    expect(order()).toEqual(["New", "Old"]);
  });
});

test("adding the same company twice keeps the first", () => {
  const first = addTarget(db, "  Acme ", NOW);
  expect(first).toMatchObject({ added: true, target: { name: "Acme" } });
  const again = addTarget(db, "Acme, Inc.", NOW);
  expect(again.added).toBe(false);
  expect({ ...again.target }).toEqual({ ...first.target });
  expect(findTarget(db, "ACME LLC")?.id).toBe(first.target.id);
  expect(listTargets(db)).toHaveLength(1);
});

test("a target with nobody is listed, and can be removed", () => {
  const { target } = addTarget(db, "Initech", NOW);
  expect(listTargets(db)).toEqual([{ ...target, rankedFor: null, noTitle: 0, paths: [] }]);
  expect(removeTarget(db, target.id)).toBe(true);
  expect(removeTarget(db, target.id)).toBe(false);
  expect(listTargets(db)).toEqual([]);
});

test("refuses empty and overlong names", () => {
  for (const bad of ["", " ,. ", "x".repeat(201)]) {
    expect(() => addTarget(db, bad)).toThrow(UsageError);
  }
});

describe("who to ask (F-210)", () => {
  const first = () => listTargets(db, { now: NOW })[0];

  test("search role ranks a same-role person above a stronger different-role one only by the +1", async () => {
    await load([
      { name: "Big", company: "Acme" },
      { name: "Pm", company: "Acme", title: "Senior Product Manager" },
      { name: "Eng", company: "Acme" },
      { name: "Gone", company: "Acme", title: "Product Manager" },
    ]);
    await load(
      [
        { name: "Big", company: "Acme" },
        { name: "Pm", company: "Acme", title: "Senior Product Manager" },
        { name: "Eng", company: "Acme" },
        { name: "Gone", company: "Hooli" },
      ],
      "2026-12-16",
    );
    addTarget(db, "Acme", NOW);
    setNote(db, idOf("Big"), { strength: 5 }, NOW);
    setNote(db, idOf("Pm"), { strength: 3 }, NOW);
    setNote(db, idOf("Eng"), { strength: 4 }, NOW);
    setNote(db, idOf("Gone"), { strength: 4 }, NOW);
    // No role: Big 5, Eng 4, Gone 4 - 1 = 3 (former), Pm 3 (current wins the tie).
    expect(order()).toEqual(["Big", "Eng", "Pm", "Gone"]);
    expect(first()?.paths.every((p) => p.closeness === null)).toBe(true);

    setSearchRole(db, "PM");
    // Big 5; Pm 3 + 1 = 4 and Gone 4 - 1 + 1 = 4 (same role) beat Eng 4 (different) on
    // closeness; Pm is current. A 5 who is in another role still leads.
    expect(order()).toEqual(["Big", "Pm", "Gone", "Eng"]);
    const t = first();
    expect(t?.rankedFor).toEqual({ title: "PM", source: "search" });
    expect(t?.noTitle).toBe(0);
    const pm = t?.paths.find((p) => p.name === "Pm Test");
    expect(pm?.closeness).toBe("same");
    expect(pm?.reasons).toEqual([
      { kind: "strength", value: 3, yours: true },
      { kind: "role", closeness: "same" },
      { kind: "lead" },
      { kind: "no-contact" },
    ]);
    const gone = t?.paths.find((p) => p.name === "Gone Test");
    expect(gone?.reasons.map((r) => r.kind)).toEqual([
      "strength",
      "former",
      "role",
      "lead",
      "no-contact",
    ]);
    expect(t?.paths.find((p) => p.name === "Eng Test")?.closeness).toBe("different");
  });

  test("a target's own role replaces the search role; clearing it falls back", async () => {
    await load([
      { name: "Pm", company: "Acme", title: "Product Manager" },
      { name: "Eng", company: "Acme", title: "Software Engineer" },
    ]);
    // Equal estimates (1): with no role, name decides.
    const { target } = addTarget(db, "Acme", NOW);
    expect(target.role).toBeNull();
    setSearchRole(db, "Software Engineer");
    expect(order()).toEqual(["Eng", "Pm"]);
    expect(setTargetRole(db, target.id, "  Product\nManager ").role).toBe("Product Manager");
    expect(first()?.rankedFor).toEqual({ title: "Product Manager", source: "target" });
    expect(order()).toEqual(["Pm", "Eng"]);
    expect(setTargetRole(db, target.id, " ").role).toBeNull();
    expect(first()?.rankedFor).toEqual({ title: "Software Engineer", source: "search" });
    expect(order()).toEqual(["Eng", "Pm"]);

    // add_target with a role sets it on a target already on the list.
    expect(addTarget(db, "Acme, Inc.", NOW, { role: "PM" })).toMatchObject({
      added: false,
      target: { role: "PM" },
    });
    expect(setSearchRole(db, "")).toBeNull();
    expect(getSearchRole(db)).toBeNull();
    expect(first()?.rankedFor).toEqual({ title: "PM", source: "target" });
    expect(() => setTargetRole(db, 999, "PM")).toThrow(
      expect.objectContaining({ code: "TARGET_NOT_FOUND" }),
    );
    expect(() => setSearchRole(db, "&&")).toThrow(expect.objectContaining({ code: "ROLE_EMPTY" }));
  });

  test("no role set: order unchanged, closeness null", async () => {
    await load([
      { name: "Ann", company: "Acme", messages: [["in", "2026-11-01"]] },
      { name: "Bob", company: "Acme" },
    ]);
    addTarget(db, "Acme", NOW);
    const t = first();
    expect(t?.rankedFor).toBeNull();
    expect(t?.noTitle).toBe(0);
    expect(order()).toEqual(["Ann", "Bob"]);
    expect(t?.paths.map((p) => p.closeness)).toEqual([null, null]);
    expect(t?.paths[0]?.reasons).toEqual([
      { kind: "strength", value: 3, yours: false },
      { kind: "recent", last: "2026-11-01T10:00:00Z" },
    ]);
  });

  test("recency bucket breaks ties", async () => {
    await load([
      {
        name: "Old",
        company: "Acme",
        messages: [
          ["in", "2021-03-01"],
          ["out", "2021-04-01"],
          ["in", "2021-05-01"],
        ],
      },
      { name: "Mid", company: "Acme", messages: [["in", "2024-06-01"]] },
      { name: "New", company: "Acme", messages: [["in", "2026-09-01"]] },
    ]);
    addTarget(db, "Acme", NOW);
    for (const n of ["Old", "Mid", "New"]) setNote(db, idOf(n), { strength: 3 }, NOW);
    // All 3. Old has the most interactions, but New is in the last year and Mid in the last 3.
    expect(order()).toEqual(["New", "Mid", "Old"]);
    const kinds = first()?.paths.map((p) => p.reasons.at(-1)?.kind);
    expect(kinds).toEqual(["recent", "contact", "contact"]);
  });

  test("people with no title get no-title and count in noTitle", async () => {
    await load([
      { name: "Blank", company: "Acme", title: "" },
      { name: "Pm", company: "Acme", title: "Product Manager" },
    ]);
    addTarget(db, "Acme", NOW);
    setNote(db, idOf("Blank"), { strength: 2 }, NOW);
    expect(first()?.noTitle).toBe(0); // no role, no count
    setSearchRole(db, "Product Manager");
    const t = first();
    expect(t?.noTitle).toBe(1);
    // Blank 2 against Pm 1 + 1 = 2: same role wins the tie; Blank is still listed.
    expect(order()).toEqual(["Pm", "Blank"]);
    expect(t?.paths[1]).toMatchObject({ closeness: "unknown", title: null });
    expect(t?.paths[1]?.reasons.map((r) => r.kind)).toEqual(["strength", "no-title", "no-contact"]);
  });

  test("hand-added people are paths, with added-by-you", async () => {
    await load([{ name: "Ann", company: "Acme" }]);
    addPerson(db, { first: "Jo", last: "Recruiter", company: "Acme", title: "Recruiter" }, NOW);
    addTarget(db, "Acme", NOW);
    setSearchRole(db, "Talent Partner");
    const jo = first()?.paths.find((p) => p.name === "Jo Recruiter");
    expect(jo).toMatchObject({ addedByYou: true, closeness: "related", status: "current" });
    expect(jo?.reasons.at(-1)).toEqual({ kind: "added-by-you" });
    expect(first()?.paths.find((p) => p.name === "Ann Test")?.addedByYou).toBe(false);
  });

  test("reasons never contain note text", async () => {
    await load([{ name: "Ann", company: "Acme", title: "Product Manager" }]);
    addTarget(db, "Acme", NOW);
    setSearchRole(db, "Product Manager");
    setNote(db, idOf("Ann"), { strength: 4, note: "SENTINEL-NOTE" }, NOW);
    expect(JSON.stringify(listTargets(db, { now: NOW }))).not.toContain("SENTINEL-NOTE");
  });
});

describe("outreach on paths (F-211)", () => {
  test("paths carry outreach stage and due; ranking unchanged", async () => {
    await load([
      { name: "Ann", company: "Acme", messages: [["in", "2026-11-01"]] },
      { name: "Bob", company: "Acme" },
    ]);
    addTarget(db, "Acme", NOW);
    const before = order();
    setOutreach(db, idOf("Bob"), { stage: "contacted", on: "2026-12-07" }, NOW, "2026-12-14");
    expect(order()).toEqual(before);
    const paths = listTargets(db, { now: NOW, today: "2026-12-14" })[0]?.paths ?? [];
    const bob = paths.find((p) => p.name === "Bob Test");
    expect(bob?.outreach).toEqual({ stage: "contacted", followUpOn: "2026-12-14", due: true });
    expect(paths.find((p) => p.name === "Ann Test")?.outreach).toBeNull();
    const earlier = listTargets(db, { now: NOW, today: "2026-12-13" })[0]?.paths ?? [];
    expect(earlier.find((p) => p.name === "Bob Test")?.outreach?.due).toBe(false);
  });
});
