// Notes, strengths and targets as a JSON file: the one part of the database that
// a LinkedIn export can't bring back.
import { RolodexError } from "./errors";
import { cleanNote, getNote, isStrength, putNote } from "./notes";
import type { SqlDatabase } from "./sql";
import { addTarget, cleanTarget } from "./targets";

export const BACKUP_FORMAT = "rolodex-notes";
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_BYTES = 50 * 1024 * 1024;

interface BackupNote {
  /** `contacts.profile_key`: database ids change when data is deleted and imported again. */
  profileKey: string;
  strength: number | null;
  note: string | null;
  updatedAt: string;
}

export interface NotesBackup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  notes: BackupNote[];
  targets: { name: string; createdAt: string }[];
}

export interface RestoreResult {
  /** People whose note or strength was written. */
  restored: number;
  /** People whose note here is as new as the file's, or newer, and was kept. */
  kept: number;
  /** Profile keys in the file that no imported export has. Nothing is stored for them. */
  notFound: string[];
  targetsAdded: number;
}

export function createBackup(db: SqlDatabase, now: Date = new Date()): NotesBackup {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    notes: db.all<BackupNote>(
      `SELECT c.profile_key AS profileKey, n.strength, n.note, n.updated_at AS updatedAt
         FROM contact_notes n JOIN contacts c ON c.id = n.contact_id ORDER BY c.profile_key`,
    ),
    targets: db.all<{ name: string; createdAt: string }>(
      "SELECT name, created_at AS createdAt FROM targets ORDER BY name_norm",
    ),
  };
}

/** Messages give a position in the file, never its contents. */
const damaged = (what: string) =>
  new RolodexError(`not a usable rolodex notes file: ${what}`, "BACKUP_ERROR");

export function checkBackupSize(bytes: number): void {
  if (bytes > MAX_BACKUP_BYTES) throw damaged("it is larger than the size limit");
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const PROFILE_KEY = /^(?:linkedin\.com\/in\/[^\s/?#]+|noprofile:[0-9a-f]{16})$/;

/** Exactly what `toISOString` writes, so dates compare correctly as text. */
function isTimestamp(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)) return false;
  const ms = Date.parse(v);
  return !Number.isNaN(ms) && new Date(ms).toISOString() === v;
}

/** Run a core check on a value from the file, reporting a failure as a damaged file. */
function checked<T>(what: string, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof RolodexError) throw damaged(what);
    throw e;
  }
}

/** Check every field of an untrusted file. Throws `BACKUP_ERROR` or `BACKUP_TOO_NEW`. */
export function parseBackup(text: string): NotesBackup {
  checkBackupSize(text.length);
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw damaged("it isn't valid JSON");
  }
  if (!isObject(raw) || raw.format !== BACKUP_FORMAT) throw damaged("unknown format");
  if (typeof raw.version !== "number" || !Number.isInteger(raw.version) || raw.version < 1) {
    throw damaged("unknown version");
  }
  if (raw.version > BACKUP_VERSION) {
    throw new RolodexError("notes file was created by a newer rolodex", "BACKUP_TOO_NEW");
  }
  if (!isTimestamp(raw.exportedAt)) throw damaged("bad export date");
  if (!Array.isArray(raw.notes) || !Array.isArray(raw.targets)) throw damaged("missing a list");

  const notes = raw.notes.map((n: unknown, i): BackupNote => {
    const what = `note ${i + 1}`;
    if (!isObject(n)) throw damaged(what);
    const { profileKey, strength, note, updatedAt } = n;
    if (typeof profileKey !== "string" || !PROFILE_KEY.test(profileKey)) throw damaged(what);
    if (strength !== null && !isStrength(strength)) throw damaged(what);
    if (note !== null && typeof note !== "string") throw damaged(what);
    if (!isTimestamp(updatedAt)) throw damaged(what);
    const clean = note === null ? null : checked(what, () => cleanNote(note));
    if (strength === null && clean === null) throw damaged(what);
    return { profileKey, strength, note: clean, updatedAt };
  });
  const targets = raw.targets.map((t: unknown, i) => {
    const what = `target ${i + 1}`;
    if (!isObject(t)) throw damaged(what);
    const { name, createdAt } = t;
    if (typeof name !== "string" || !isTimestamp(createdAt)) throw damaged(what);
    return { name: checked(what, () => cleanTarget(name)).name, createdAt };
  });
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: raw.exportedAt,
    notes,
    targets,
  };
}

/** Merge a notes file in one transaction: the newer note wins, and no target is removed. */
export function restoreBackup(
  db: SqlDatabase,
  text: string,
  now: Date = new Date(),
): RestoreResult {
  const backup = parseBackup(text);
  const latest = now.toISOString();
  return db.transaction(() => {
    const result: RestoreResult = { restored: 0, kept: 0, notFound: [], targetsAdded: 0 };
    for (const { profileKey, ...n } of backup.notes) {
      const contact = db.get<{ id: number }>("SELECT id FROM contacts WHERE profile_key = $k", {
        k: profileKey,
      });
      if (!contact) {
        result.notFound.push(profileKey);
        continue;
      }
      // A date in the future would beat every later edit, so it counts as now.
      let updatedAt = n.updatedAt;
      if (updatedAt > latest) updatedAt = latest;
      const here = getNote(db, contact.id);
      if (here && here.updatedAt >= updatedAt) {
        result.kept++;
        continue;
      }
      putNote(db, contact.id, { ...n, updatedAt });
      result.restored++;
    }
    for (const t of backup.targets) {
      if (addTarget(db, t.name, new Date(t.createdAt)).added) result.targetsAdded++;
    }
    return result;
  });
}
