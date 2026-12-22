import { afterEach, describe, expect, test } from "bun:test";
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { openDb } from "../src/core/bun";
import {
  addTarget,
  createBackup,
  findTarget,
  getNote,
  listTargets,
  removeTarget,
  type SqlDatabase,
  setNote,
  show,
  stats,
} from "../src/core/index";
import { setUp } from "../src/mcp/setup";
import { cleanup, fixtureFiles, tmpDir } from "./helpers";

const open: SqlDatabase[] = [];
const closeAll = () => {
  for (const db of open.splice(0)) db.close();
};
afterEach(() => {
  closeAll();
  cleanup();
});

/** One start of the server. Earlier ones are closed first, as after a restart. */
async function start(env: Record<string, string | undefined>) {
  closeAll();
  const ctx = await setUp(env, openDb);
  if (ctx.db) open.push(ctx.db);
  return ctx;
}

const NAME = "Complete_LinkedInDataExport_12-15-2026.zip";
function exportZip(name = NAME, files = fixtureFiles()): string {
  const path = join(tmpDir(), name);
  writeFileSync(
    path,
    zipSync(Object.fromEntries([...files].map(([n, text]) => [n, strToU8(text)]))),
  );
  return path;
}
test("a first-installment export gets a plain explanation", async () => {
  const first = new Map([
    ["Profile.csv", "x"],
    ["Positions.csv", "x"],
  ]);
  const ctx = await start({
    ROLODEX_DB: join(tmpDir(), "data", "rolodex.db"),
    ROLODEX_EXPORT: exportZip("Basic_LinkedInDataExport_12-22-2026.zip", first),
  });
  expect(ctx.problems).toHaveLength(1);
  expect(ctx.problems[0]).toContain("first part of the LinkedIn export");
  expect(ctx.problems[0]).not.toContain("/");
});

const newDb = () => join(tmpDir(), "data", "rolodex.db");
const contacts = (db: SqlDatabase | null) => stats(db as SqlDatabase).contacts;
const idOf = (db: SqlDatabase, name: string) => (show(db, name) as { id: number }).id;

/** A notes file with a note on Ada and Acme as a target. */
async function notesFile(note = "From the web app", target = "Acme"): Promise<string> {
  const { db } = await start({
    ROLODEX_DB: newDb(),
    ROLODEX_EXPORT: exportZip(),
    ROLODEX_ALLOW_CHANGES: "true",
  });
  if (!db) throw new Error("no database");
  setNote(db, idOf(db, "Ada"), { note });
  addTarget(db, target);
  const path = join(tmpDir(), "notes.json");
  writeFileSync(path, JSON.stringify(createBackup(db)));
  return path;
}

describe("settings", () => {
  test("empty and unfilled settings count as unset", async () => {
    for (const value of [undefined, "", "  ", "$" + "{user_config.export_file}"]) {
      const ctx = await start({
        ROLODEX_DB: newDb(),
        ROLODEX_EXPORT: value,
        ROLODEX_NOTES: value,
        ROLODEX_ALLOW_CHANGES: value,
      });
      expect(ctx).toMatchObject({ problems: [], allowChanges: false });
      expect(contacts(ctx.db)).toBe(0);
    }
  });

  test('only "true" allows changes; otherwise the database itself refuses writes', async () => {
    const path = newDb();
    for (const value of [undefined, "false", "1", "TRUE", "yes"]) {
      const { db, allowChanges } = await start({ ROLODEX_DB: path, ROLODEX_ALLOW_CHANGES: value });
      expect(allowChanges).toBe(false);
      expect(() => addTarget(db as SqlDatabase, "Acme")).toThrow(/readonly/);
    }
    const ctx = await start({ ROLODEX_DB: path, ROLODEX_ALLOW_CHANGES: "true" });
    expect(addTarget(ctx.db as SqlDatabase, "Acme").added).toBe(true);
  });
});

describe("LinkedIn export", () => {
  test("is imported once", async () => {
    const env = { ROLODEX_DB: newDb(), ROLODEX_EXPORT: exportZip() };
    const first = await start(env);
    expect(first.problems).toEqual([]);
    expect(contacts(first.db)).toBe(10);
    const again = await start(env);
    expect(again.problems).toEqual([]);
    expect(stats(again.db as SqlDatabase).imports).toHaveLength(1);
  });

  test("a bad file is explained without its path, and earlier data still answers", async () => {
    const path = newDb();
    await start({ ROLODEX_DB: path, ROLODEX_EXPORT: exportZip() });

    const damaged = join(tmpDir(), NAME);
    writeFileSync(damaged, "PK\u0003\u0004 not really a zip");
    const noConnections = exportZip(NAME, new Map([["messages.csv", "x"]]));
    const renamed = join(tmpDir(), "export.zip");
    copyFileSync(exportZip(), renamed);

    for (const [file, words] of [
      [join(tmpDir(), "gone", NAME), "can't be found"],
      [damaged, "corrupt"],
      [noConnections, "Connections.csv"],
      [renamed, "must contain the export date"],
    ] as const) {
      const ctx = await start({ ROLODEX_DB: path, ROLODEX_EXPORT: file });
      expect(ctx.problems).toHaveLength(1);
      expect(ctx.problems[0]).toContain(words);
      expect(ctx.problems[0]).not.toContain(tmpDir().slice(0, 8));
      expect(ctx.problems[0]).not.toContain("--");
      expect(contacts(ctx.db)).toBe(10);
    }
  });
});

describe("notes file", () => {
  test("is restored once: a target removed later stays removed", async () => {
    const env = {
      ROLODEX_NOTES: await notesFile(),
      ROLODEX_DB: newDb(),
      ROLODEX_EXPORT: exportZip(),
      ROLODEX_ALLOW_CHANGES: "true",
    };
    const first = (await start(env)).db as SqlDatabase;
    expect(getNote(first, idOf(first, "Ada"))?.note).toBe("From the web app");
    removeTarget(first, findTarget(first, "Acme")?.id as number);

    const second = (await start(env)).db as SqlDatabase;
    expect(listTargets(second)).toEqual([]);

    const changed = await notesFile("Newer", "Globex");
    const third = (await start({ ...env, ROLODEX_NOTES: changed })).db as SqlDatabase;
    expect(listTargets(third).map((t) => t.name)).toEqual(["Globex"]);
  });

  test("chosen before the export: notes load once the people are there", async () => {
    const notes = await notesFile();
    const path = newDb();
    const early = await start({ ROLODEX_DB: path, ROLODEX_NOTES: notes });
    expect(early.problems[0]).toContain("(1 in total)");
    const later = await start({
      ROLODEX_DB: path,
      ROLODEX_NOTES: notes,
      ROLODEX_EXPORT: exportZip(),
    });
    expect(later.problems).toEqual([]);
    const db = later.db as SqlDatabase;
    expect(getNote(db, idOf(db, "Ada"))?.note).toBe("From the web app");
  });

  test("a damaged or missing file changes nothing and is explained", async () => {
    const bad = join(tmpDir(), "bad.json");
    writeFileSync(bad, '{"format":"rolodex-notes","note":"SENTINEL');
    for (const file of [bad, join(tmpDir(), "gone.json")]) {
      const ctx = await start({
        ROLODEX_DB: newDb(),
        ROLODEX_EXPORT: exportZip(),
        ROLODEX_NOTES: file,
      });
      expect(ctx.problems).toHaveLength(1);
      expect(ctx.problems[0]).toContain("notes file");
      expect(ctx.problems[0]).not.toContain("SENTINEL");
      expect(contacts(ctx.db)).toBe(10);
    }
  });
});

describe("database", () => {
  test("one from a newer rolodex is explained and left alone", async () => {
    const path = newDb();
    const { db } = await start({ ROLODEX_DB: path, ROLODEX_EXPORT: exportZip() });
    db?.exec("PRAGMA query_only = OFF; PRAGMA user_version = 99");
    const ctx = await start({ ROLODEX_DB: path, ROLODEX_EXPORT: exportZip() });
    expect(ctx.db).toBeNull();
    expect(ctx.problems).toHaveLength(1);
    expect(ctx.problems[0]).toContain("newer version");

    const { Database } = await import("bun:sqlite");
    const raw = new Database(path, { readonly: true });
    expect(raw.query("PRAGMA user_version").get()).toEqual({ user_version: 99 });
    expect(raw.query("SELECT COUNT(*) AS n FROM contacts").get()).toEqual({ n: 10 });
    raw.close();
  });

  test("a missing node:sqlite asks for a Claude Desktop update", async () => {
    const ctx = await setUp({ ROLODEX_DB: newDb() }, () => {
      throw Object.assign(new Error("No such built-in module: node:sqlite"), {
        code: "ERR_UNKNOWN_BUILTIN_MODULE",
      });
    });
    expect(ctx.db).toBeNull();
    expect(ctx.problems[0]).toContain("Update Claude Desktop");
  });

  test("an unusable path doesn't stop the server", async () => {
    const ctx = await start({ ROLODEX_DB: tmpDir() });
    expect(ctx.db).toBeNull();
    expect(ctx.problems).toHaveLength(1);
  });
});
