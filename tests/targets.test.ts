import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  addTarget,
  findTarget,
  importExport,
  listTargets,
  openExportBytes,
  removeTarget,
  type SqlDatabase,
  setNote,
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
  messages?: Message[];
}

async function load(people: Person[], exportDate = "2026-12-15") {
  const conn = ["First Name,Last Name,URL,Email Address,Company,Position,Connected On"];
  const msg = ["CONVERSATION ID,FROM,SENDER PROFILE URL,TO,RECIPIENT PROFILE URLS,DATE,FOLDER"];
  for (const p of people) {
    const url = `https://www.linkedin.com/in/test-${p.name.toLowerCase()}`;
    conn.push(`${p.name},Test,${url},,"${p.company}",Engineer,01 Jan 2020`);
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
  expect(listTargets(db)).toEqual([{ ...target, paths: [] }]);
  expect(removeTarget(db, target.id)).toBe(true);
  expect(removeTarget(db, target.id)).toBe(false);
  expect(listTargets(db)).toEqual([]);
});

test("refuses empty and overlong names", () => {
  for (const bad of ["", " ,. ", "x".repeat(201)]) {
    expect(() => addTarget(db, bad)).toThrow(UsageError);
  }
});
