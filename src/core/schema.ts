import { RolodexError } from "./errors";
import type { SqlDatabase } from "./sql";

export const SCHEMA_VERSION = 2;

export const MIGRATIONS: Record<number, string> = {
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
  2: `
    CREATE TABLE contact_notes (
      contact_id INTEGER PRIMARY KEY REFERENCES contacts(id),
      strength INTEGER CHECK (strength BETWEEN 1 AND 5),
      note TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE targets (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      name_norm TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );
  `,
};

/** Bring a database up to `SCHEMA_VERSION`. Refuses one made by a newer rolodex. */
export function migrate(db: SqlDatabase): void {
  const version = () => db.get<{ user_version: number }>("PRAGMA user_version")?.user_version ?? 0;
  const current = version();
  if (current > SCHEMA_VERSION) {
    throw new RolodexError("database was created by a newer rolodex", "SCHEMA_TOO_NEW");
  }
  if (current === SCHEMA_VERSION) return;
  db.transaction(() => {
    // Read again now that we hold the lock: another process may have just done this.
    for (let v = version() + 1; v <= SCHEMA_VERSION; v++) {
      db.exec(MIGRATIONS[v] as string);
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  });
}
