import type { Database } from "bun:sqlite";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/core/index";

export const FIXTURE_DIR = join(import.meta.dir, "fixtures", "basic");
export const FIXTURE_DATE = "2026-12-15";

const dirs: string[] = [];
const dbs: Database[] = [];

/** A new temp folder, removed by `cleanup()` (register with `afterEach(cleanup)`). */
export function tmpDir(): string {
  const d = mkdtempSync(join(tmpdir(), "rolodex-test-"));
  dirs.push(d);
  return d;
}

/** A fresh database in a temp folder, closed by `cleanup()`. */
export function freshDb(): { db: Database; path: string } {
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

export const count = (db: Database, sql: string): number =>
  (db.query(sql).get() as { n: number }).n;
