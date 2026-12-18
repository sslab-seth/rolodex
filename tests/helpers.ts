import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { openDb } from "../src/core/bun";
import { migrate, type SqlDatabase, WasmSqlDatabase } from "../src/core/index";

export const FIXTURE_DIR = join(import.meta.dir, "fixtures", "basic");
export const FIXTURE_DATE = "2026-12-15";

/** Which storage adapter `freshDb` uses: `bun` (default) or `wasm` (`ROLODEX_TEST_ADAPTER=wasm`). */
export const ADAPTER: "bun" | "wasm" = process.env.ROLODEX_TEST_ADAPTER === "wasm" ? "wasm" : "bun";

const sqlite3 = ADAPTER === "wasm" ? await sqlite3InitModule() : null;

const dirs: string[] = [];
const dbs: SqlDatabase[] = [];

/** A new temp folder, removed by `cleanup()` (register with `afterEach(cleanup)`). */
export function tmpDir(): string {
  const d = mkdtempSync(join(tmpdir(), "rolodex-test-"));
  dirs.push(d);
  return d;
}

/** In-memory SQLite WASM database, migrated. Closed by `cleanup()`. */
export async function wasmDb(): Promise<SqlDatabase> {
  const s = sqlite3 ?? (await sqlite3InitModule());
  const db = new WasmSqlDatabase(new s.oo1.DB(":memory:", "c"));
  migrate(db);
  dbs.push(db);
  return db;
}

/**
 * A fresh, migrated database, closed by `cleanup()`: bun:sqlite in a temp
 * folder, or SQLite WASM in memory (`path` null) when `ADAPTER` is `wasm`.
 */
export function freshDb(): { db: SqlDatabase; path: string | null } {
  if (sqlite3) {
    const db = new WasmSqlDatabase(new sqlite3.oo1.DB(":memory:", "c"));
    migrate(db);
    dbs.push(db);
    return { db, path: null };
  }
  return bunDb();
}

/** A fresh bun:sqlite database on a temp file, whatever `ADAPTER` is. */
export function bunDb(): { db: ReturnType<typeof openDb>; path: string } {
  const path = join(tmpDir(), "data", "rolodex.db");
  const db = openDb(path);
  dbs.push(db);
  return { db, path };
}

export function cleanup(): void {
  for (const db of dbs.splice(0)) {
    try {
      db.close();
    } catch {
      // already closed
    }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

/** The basic fixture's files as name -> text. */
export function fixtureFiles(): Map<string, string> {
  const m = new Map<string, string>();
  for (const name of readdirSync(FIXTURE_DIR)) {
    if (name.endsWith(".csv")) m.set(name, readFileSync(join(FIXTURE_DIR, name), "utf8"));
  }
  return m;
}

/** Copy of the fixture files with a text replacement applied to one file. */
export function withEdit(
  files: Map<string, string>,
  file: string,
  from: string,
  to: string,
): Map<string, string> {
  const out = new Map(files);
  const text = out.get(file);
  if (text === undefined || !text.includes(from)) throw new Error(`fixture edit failed: ${file}`);
  out.set(file, text.replace(from, to));
  return out;
}

export const count = (db: SqlDatabase, sql: string): number =>
  (db.get<{ n: number }>(sql) as { n: number }).n;
