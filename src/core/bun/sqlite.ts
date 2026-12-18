import { Database } from "bun:sqlite";
import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import { migrate } from "../schema";
import type { SqlDatabase, SqlParams } from "../sql";

/** `SqlDatabase` over `bun:sqlite`. `db.query` already caches statements by SQL text. */
export class BunSqlDatabase implements SqlDatabase {
  readonly raw: Database;

  constructor(raw: Database) {
    this.raw = raw;
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  get<T>(sql: string, params: SqlParams = {}): T | null {
    return this.raw.query<T, SqlParams>(sql).get(params);
  }

  all<T>(sql: string, params: SqlParams = {}): T[] {
    return this.raw.query<T, SqlParams>(sql).all(params);
  }

  run(sql: string, params: SqlParams = {}): { changes: number } {
    return { changes: this.raw.query(sql).run(params).changes };
  }

  transaction<T>(fn: () => T): T {
    return this.raw.transaction(fn)();
  }

  close(): void {
    this.raw.close();
  }
}

/**
 * Open or create the rolodex database. The file, its WAL and SHM are created
 * with mode 0600 and the folder with 0700; existing files are tightened to 0600.
 */
export function openDb(path: string): BunSqlDatabase {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const oldMask = process.umask(0o077);
  let db: BunSqlDatabase | undefined;
  try {
    closeSync(openSync(path, "a", 0o600));
    chmodSync(path, 0o600);
    db = new BunSqlDatabase(new Database(path, { strict: true }));
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    migrate(db);
    // Make sure -wal/-shm exist now, while the umask is in effect.
    db.exec("INSERT OR IGNORE INTO meta(key, value) VALUES ('created_at', datetime('now'))");
  } catch (e) {
    db?.close();
    throw e;
  } finally {
    process.umask(oldMask);
  }
  for (const suffix of ["-wal", "-shm"]) {
    try {
      chmodSync(path + suffix, 0o600);
    } catch {
      // Not created; nothing to tighten.
    }
  }
  return db;
}
