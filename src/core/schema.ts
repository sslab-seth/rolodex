import { RolodexError } from "./errors";
import type { SqlDatabase } from "./sql";

export const SCHEMA_VERSION = 10;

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
  3: `
    -- The user's own company and title for a contact. No import ever changes it.
    CREATE TABLE contact_roles (
      contact_id INTEGER PRIMARY KEY REFERENCES contacts(id),
      company TEXT,
      company_norm TEXT,
      title TEXT,
      updated_at TEXT NOT NULL,
      CHECK (company IS NOT NULL OR title IS NOT NULL)
    );
    CREATE INDEX idx_roles_company ON contact_roles(company_norm);

    -- Every job on record: imported observations, plus the hand-entered role (manual = 1).
    CREATE VIEW employment AS
      SELECT id, contact_id, company, company_norm, title, observed_on, import_id, 0 AS manual
        FROM employment_observations
      UNION ALL
      SELECT NULL, contact_id, company, company_norm, title, substr(updated_at, 1, 10), NULL, 1
        FROM contact_roles;

    -- Current job: the hand-entered role if there is one, else the latest observation.
    DROP VIEW current_employment;
    CREATE VIEW current_employment AS
      SELECT contact_id, company, company_norm, title,
             substr(updated_at, 1, 10) AS observed_on, 1 AS manual
        FROM contact_roles
      UNION ALL
      SELECT o.contact_id, o.company, o.company_norm, o.title, o.observed_on, 0
        FROM employment_observations o
        WHERE NOT EXISTS (SELECT 1 FROM contact_roles r WHERE r.contact_id = o.contact_id)
          AND o.id = (
            SELECT o2.id FROM employment_observations o2
            WHERE o2.contact_id = o.contact_id
            ORDER BY o2.observed_on DESC, o2.import_id DESC, o2.id DESC
            LIMIT 1
          );
  `,
  4: `
    -- A hand-entered role still wins, but a title-only one keeps the latest imported company.
    DROP VIEW current_employment;
    CREATE VIEW current_employment AS
      SELECT r.contact_id,
             CASE WHEN r.company IS NULL THEN o.company ELSE r.company END AS company,
             CASE WHEN r.company IS NULL THEN o.company_norm ELSE r.company_norm END AS company_norm,
             r.title,
             substr(r.updated_at, 1, 10) AS observed_on, 1 AS manual
        FROM contact_roles r
        LEFT JOIN employment_observations o ON o.id = (
          SELECT o2.id FROM employment_observations o2
          WHERE o2.contact_id = r.contact_id
          ORDER BY o2.observed_on DESC, o2.import_id DESC, o2.id DESC
          LIMIT 1
        )
      UNION ALL
      SELECT o.contact_id, o.company, o.company_norm, o.title, o.observed_on, 0
        FROM employment_observations o
        WHERE NOT EXISTS (SELECT 1 FROM contact_roles r WHERE r.contact_id = o.contact_id)
          AND o.id = (
            SELECT o2.id FROM employment_observations o2
            WHERE o2.contact_id = o.contact_id
            ORDER BY o2.observed_on DESC, o2.import_id DESC, o2.id DESC
            LIMIT 1
          );
  `,
  5: `
    -- People the user adds by hand (added_at set; profile_key is person:<hex>), what the
    -- user says about how they know them, and names the user fixed (no import changes them).
    ALTER TABLE contacts ADD COLUMN added_at TEXT;
    ALTER TABLE contacts ADD COLUMN how_known TEXT;
    ALTER TABLE contacts ADD COLUMN name_by_you_at TEXT;

    -- One-way hashes of deleted people's keys and links: imports skip them.
    CREATE TABLE deleted_people (key_hash TEXT PRIMARY KEY, deleted_at TEXT NOT NULL);

    -- Pairs the user said are not the same person, by key (ids change on re-import).
    CREATE TABLE merge_dismissed (
      person_key TEXT NOT NULL,
      other_key TEXT NOT NULL,
      dismissed_at TEXT NOT NULL,
      PRIMARY KEY (person_key, other_key)
    );
  `,
  6: `
    -- The role the user is after at one target company (F-210). Null: the search-wide role,
    -- kept in meta as search_role, applies.
    ALTER TABLE targets ADD COLUMN role TEXT;
  `,
  7: `
    -- Asking people for help (F-211): one record per person, stages and dates only, never
    -- message text. Every stage change is an event.
    CREATE TABLE outreach (
      contact_id INTEGER PRIMARY KEY REFERENCES contacts(id),
      stage TEXT NOT NULL,
      company TEXT,
      started_on TEXT NOT NULL,
      stage_on TEXT NOT NULL,
      follow_up_on TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX outreach_follow_up ON outreach(follow_up_on);

    CREATE TABLE outreach_events (
      id INTEGER PRIMARY KEY,
      contact_id INTEGER NOT NULL REFERENCES contacts(id),
      stage TEXT NOT NULL,
      on_day TEXT NOT NULL
    );
    CREATE UNIQUE INDEX outreach_events_unique ON outreach_events(contact_id, stage, on_day);
  `,
  8: `
    -- Job applications (F-212): company, job, day, how the user applied and how far it got.
    -- Stages, dates and links only, never message or job-description text.
    CREATE TABLE applications (
      id INTEGER PRIMARY KEY,
      company TEXT NOT NULL,
      company_norm TEXT NOT NULL,
      job_title TEXT,
      applied_on TEXT NOT NULL,
      channel TEXT NOT NULL,
      stage TEXT NOT NULL,
      stage_on TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX applications_company ON applications(company_norm);
    CREATE INDEX applications_stage ON applications(stage);

    CREATE TABLE application_events (
      id INTEGER PRIMARY KEY,
      application_id INTEGER NOT NULL REFERENCES applications(id),
      stage TEXT NOT NULL,
      on_day TEXT NOT NULL
    );
    CREATE UNIQUE INDEX application_events_unique
      ON application_events(application_id, stage, on_day);

    -- The people behind an application: who referred the user, the recruiter, who they talked to.
    CREATE TABLE application_people (
      application_id INTEGER NOT NULL REFERENCES applications(id),
      contact_id INTEGER NOT NULL REFERENCES contacts(id),
      part TEXT NOT NULL
    );
    CREATE UNIQUE INDEX application_people_unique
      ON application_people(application_id, contact_id, part);
    CREATE INDEX application_people_contact ON application_people(contact_id);
  `,
  9: `
    -- "Skip this week" on the reconnect list (F-213): one row per person, days as YYYY-MM-DD.
    -- An expired row (until_day <= today) is ignored, and replaced on the next skip.
    CREATE TABLE reconnect_skips (
      contact_id INTEGER PRIMARY KEY REFERENCES contacts(id),
      skipped_on TEXT NOT NULL,
      until_day TEXT NOT NULL
    );
  `,
  10: `
    -- Time apart (F-231): the day the user says they were last in touch, set by hand. Its own
    -- table, because a contact_notes row goes once its strength and note are empty.
    CREATE TABLE last_in_touch (
      contact_id INTEGER PRIMARY KEY REFERENCES contacts(id),
      day TEXT NOT NULL,
      updated_at TEXT NOT NULL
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
