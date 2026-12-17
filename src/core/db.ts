import { Database } from "bun:sqlite";
import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import { RolodexError } from "./errors";

export const SCHEMA_VERSION = 1;

const MIGRATIONS: Record<number, string> = {
  1: `
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

    CREATE TABLE imports (
      id INTEGER PRIMARY KEY,
      sha256 TEXT NOT NULL UNIQUE,
      source_name TEXT NOT NULL,
      kind TEXT NOT NULL,
      export_date TEXT NOT NULL,
      imported_at TEXT NOT NULL,
      counts TEXT NOT NULL
    );

    CREATE TABLE contacts (
      id INTEGER PRIMARY KEY,
      profile_key TEXT NOT NULL UNIQUE,
      profile_url TEXT,
      first_name TEXT,
      last_name TEXT,
      email TEXT,
      connected_on TEXT,
      is_connection INTEGER NOT NULL DEFAULT 0,
      first_import_id INTEGER REFERENCES imports(id),
      last_import_id INTEGER REFERENCES imports(id)
    );

    CREATE TABLE employment_observations (
      id INTEGER PRIMARY KEY,
      contact_id INTEGER NOT NULL REFERENCES contacts(id),
      company TEXT,
      company_norm TEXT,
      title TEXT,
      observed_on TEXT NOT NULL,
      import_id INTEGER NOT NULL REFERENCES imports(id),
      UNIQUE (contact_id, company_norm, title, import_id)
    );

    CREATE TABLE interactions (
      id INTEGER PRIMARY KEY,
      contact_id INTEGER NOT NULL REFERENCES contacts(id),
      kind TEXT NOT NULL CHECK (kind IN ('message','invitation','endorsement_received','endorsement_given')),
      direction TEXT NOT NULL CHECK (direction IN ('in','out')),
      occurred_at TEXT NOT NULL,
      source_key TEXT NOT NULL UNIQUE,
      import_id INTEGER NOT NULL REFERENCES imports(id)
    );

    CREATE INDEX idx_obs_company ON employment_observations(company_norm);
    CREATE INDEX idx_obs_contact_date ON employment_observations(contact_id, observed_on);
    CREATE INDEX idx_int_contact_date ON interactions(contact_id, occurred_at);

    -- Current employer: the observation with the latest (observed_on, import_id), then id.
    CREATE VIEW current_employment AS
      SELECT o.* FROM employment_observations o
      WHERE o.id = (
        SELECT o2.id FROM employment_observations o2
        WHERE o2.contact_id = o.contact_id
        ORDER BY o2.observed_on DESC, o2.import_id DESC, o2.id DESC
        LIMIT 1
      );
  `,
};

function migrate(db: Database): void {
  const row = db.query("PRAGMA user_version").get() as { user_version: number };
  const current = row.user_version;
  if (current > SCHEMA_VERSION) {
    throw new RolodexError("database was created by a newer rolodex", "SCHEMA_TOO_NEW");
  }
  if (current === SCHEMA_VERSION) return;
  db.transaction(() => {
    for (let v = current + 1; v <= SCHEMA_VERSION; v++) {
      db.exec(MIGRATIONS[v] as string);
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  })();
}

/**
 * Open or create the rolodex database. The file, its WAL and SHM are created
 * with mode 0600 and the folder with 0700; existing files are tightened to 0600.
 */
export function openDb(path: string): Database {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const oldMask = process.umask(0o077);
  let db: Database | undefined;
  try {
    closeSync(openSync(path, "a", 0o600));
    chmodSync(path, 0o600);
    db = new Database(path, { strict: true });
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
