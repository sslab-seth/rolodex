// What rolodex holds about the user's network (F-218): counts, size and the last backup.
// Each interface adds where the data lives; the core only knows the database.
import { activeSkipCount } from "./reconnect";
import type { SqlDatabase } from "./sql";
import { handSetCount } from "./touch";

export interface DataSummary {
  contacts: number;
  connections: number;
  addedByYou: number;
  /** Contacts with note text. */
  notes: number;
  /** Contacts with a strength the user set. */
  strengths: number;
  /** Hand-entered companies and titles. */
  roles: number;
  targets: number;
  /** People with an outreach record. */
  outreach: number;
  /** Job applications recorded. */
  applications: number;
  /** People skipped on the reconnect list whose skip is still active today. */
  reconnectSkips: number;
  /** Last-in-touch days the user set by hand (F-231). */
  lastInTouchSet: number;
  /** Deletions remembered as one-way hashes. */
  deletedPeople: number;
  /** Pairs the user said are not the same person. */
  notSame: number;
  imports: number;
  latestExport: string | null;
  searchRoleSet: boolean;
  pitchSet: boolean;
  /** When the database file was created; absent on a browser database. */
  createdAt: string | null;
  /** When a notes file was last made (ISO timestamp), or null if never. */
  lastBackupAt: string | null;
  /** The database's size in pages (not counting any `-wal` file). */
  bytes: number;
}

const meta = (db: SqlDatabase, key: string): string | null =>
  db.get<{ value: string }>("SELECT value FROM meta WHERE key = $key", { key })?.value ?? null;

/**
 * What is stored, in counts and flags. `today` is the user's own day (`localDay`), for which
 * skips count as active. A pure read, so it works under `query_only`.
 */
export function dataSummary(db: SqlDatabase, today: string): DataSummary {
  const n = (sql: string) => (db.get<{ n: number }>(sql) as { n: number }).n;
  return {
    contacts: n("SELECT COUNT(*) AS n FROM contacts"),
    connections: n("SELECT COUNT(*) AS n FROM contacts WHERE is_connection = 1"),
    addedByYou: n("SELECT COUNT(*) AS n FROM contacts WHERE added_at IS NOT NULL"),
    notes: n("SELECT COUNT(*) AS n FROM contact_notes WHERE note IS NOT NULL AND note <> ''"),
    strengths: n("SELECT COUNT(*) AS n FROM contact_notes WHERE strength IS NOT NULL"),
    roles: n("SELECT COUNT(*) AS n FROM contact_roles"),
    targets: n("SELECT COUNT(*) AS n FROM targets"),
    outreach: n("SELECT COUNT(*) AS n FROM outreach"),
    applications: n("SELECT COUNT(*) AS n FROM applications"),
    reconnectSkips: activeSkipCount(db, today),
    lastInTouchSet: handSetCount(db),
    deletedPeople: n("SELECT COUNT(*) AS n FROM deleted_people"),
    notSame: n("SELECT COUNT(*) AS n FROM merge_dismissed"),
    imports: n("SELECT COUNT(*) AS n FROM imports"),
    latestExport:
      db.get<{ d: string | null }>("SELECT MAX(export_date) AS d FROM imports")?.d ?? null,
    searchRoleSet: meta(db, "search_role") !== null,
    pitchSet: meta(db, "pitch") !== null,
    createdAt: meta(db, "created_at"),
    lastBackupAt: getLastBackup(db),
    bytes: n(
      `SELECT (SELECT page_count FROM pragma_page_count()) *
              (SELECT page_size FROM pragma_page_size()) AS n`,
    ),
  };
}

/** When a notes file was last made, or null. */
export function getLastBackup(db: SqlDatabase): string | null {
  return meta(db, "last_backup_at");
}

/** Remember that a notes file was made. One statement, so it is safe inside a transaction. */
export function recordBackup(db: SqlDatabase, now: Date = new Date()): void {
  db.run(
    `INSERT INTO meta (key, value) VALUES ('last_backup_at', $at)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    { at: now.toISOString() },
  );
}

/** A size in base 1000, as Finder and browsers show it: "999 bytes", "1.2 kB", "119 kB". */
export function formatBytes(n: number): string {
  if (n === 1) return "1 byte";
  if (n < 1000) return `${n} bytes`;
  const units = ["kB", "MB", "GB", "TB"];
  let v = n / 1000;
  let i = 0;
  while (v >= 999.5 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v < 9.95 ? v.toFixed(1) : Math.round(v).toString()} ${units[i]}`;
}
