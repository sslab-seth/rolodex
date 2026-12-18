import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import { migrate } from "../schema";
import type { SqlDatabase } from "../sql";

const LOCK_WAIT_MS = 5000;

/** Switch to WAL. SQLite's own busy timeout doesn't cover this step, so wait here. */
function useWal(db: SqlDatabase): void {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      db.exec("PRAGMA journal_mode = WAL");
      return;
    } catch (e) {
      const locked = e instanceof Error && e.message.includes("database is locked");
      if (!locked || Date.now() > deadline) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

/**
 * Open or create the rolodex database with the given driver. The file, its WAL
 * and SHM are created with mode 0600 and the folder with 0700; existing files
 * are tightened to 0600.
 */
export function openDbFile<T extends SqlDatabase>(path: string, open: (path: string) => T): T {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const oldMask = process.umask(0o077);
  let db: T | undefined;
  try {
    closeSync(openSync(path, "a", 0o600));
    chmodSync(path, 0o600);
    db = open(path);
    db.exec(`PRAGMA busy_timeout = ${LOCK_WAIT_MS}; PRAGMA foreign_keys = ON;`);
    useWal(db);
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
