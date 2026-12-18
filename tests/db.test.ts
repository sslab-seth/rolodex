import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { openDb } from "../src/core/bun";
import { RolodexError } from "../src/core/errors";
import { SCHEMA_VERSION } from "../src/core/schema";
import { cleanup, bunDb as freshDb, tmpDir } from "./helpers";

afterEach(cleanup);

const mode = (p: string) => statSync(p).mode & 0o777;

describe("openDb", () => {
  test("creates file with mode 0600", () => {
    const { path } = freshDb();
    expect(mode(path)).toBe(0o600);
  });

  test("wal file mode 0600", () => {
    const { db, path } = freshDb();
    db.exec("INSERT INTO meta (key, value) VALUES ('k', 'v')");
    expect(existsSync(`${path}-wal`)).toBe(true);
    expect(mode(`${path}-wal`)).toBe(0o600);
    expect(mode(`${path}-shm`)).toBe(0o600);
  });

  test("tightens existing 0644 file to 0600", () => {
    const path = join(tmpDir(), "old.db");
    writeFileSync(path, "", { mode: 0o644 });
    expect(mode(path)).toBe(0o644);
    openDb(path).close();
    expect(mode(path)).toBe(0o600);
  });

  test("parent dir mode 0700", () => {
    const { path } = freshDb();
    expect(mode(dirname(path))).toBe(0o700);
  });

  test("migrates to user_version 1", () => {
    const { db } = freshDb();
    expect(SCHEMA_VERSION).toBe(1);
    expect(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(1);
    const tables = db
      .all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type IN ('table','view') ORDER BY name",
      )
      .map((r) => r.name);
    expect(tables).toEqual([
      "contacts",
      "current_employment",
      "employment_observations",
      "imports",
      "interactions",
      "meta",
    ]);
    expect(
      db.raw.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get()?.journal_mode,
    ).toBe("wal");
  });

  test("reopening keeps data and version", () => {
    const { db, path } = freshDb();
    db.exec("INSERT INTO meta (key, value) VALUES ('k', 'v')");
    db.close();
    const again = openDb(path);
    expect(again.get("SELECT value FROM meta WHERE key = 'k'")).toEqual({ value: "v" });
    again.close();
  });

  test("refuses newer schema", () => {
    const dir = join(tmpDir(), "d");
    mkdirSync(dir);
    const path = join(dir, "new.db");
    const raw = new Database(path);
    raw.exec("PRAGMA user_version = 99");
    raw.close();
    expect(() => openDb(path)).toThrow(RolodexError);
    expect(() => openDb(path)).toThrow(/newer rolodex/);
  });
});
