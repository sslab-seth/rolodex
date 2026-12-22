// Notes, strengths, hand-entered roles and targets as a JSON file: the part of the
// database that a LinkedIn export can't bring back.
import { RolodexError } from "./errors";
import { cleanNote, getNote, isStrength, putNote } from "./notes";
import { cleanCompany, cleanTitle, getRole, putRole } from "./roles";
import type { SqlDatabase } from "./sql";
import { addTarget, cleanTarget } from "./targets";

export const BACKUP_FORMAT = "rolodex-notes";
export const BACKUP_VERSION = 2;
export const MAX_BACKUP_BYTES = 50 * 1024 * 1024;

interface BackupNote {
  /** `contacts.profile_key`: database ids change when data is deleted and imported again. */
  profileKey: string;
  strength: number | null;
  note: string | null;
  updatedAt: string;
}

interface BackupRole {
  profileKey: string;
  company: string | null;
  title: string | null;
  updatedAt: string;
}

export interface NotesBackup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  notes: BackupNote[];
  /** Added in version 2; read as empty from a version 1 file. */
  roles: BackupRole[];
  targets: { name: string; createdAt: string }[];
}

export interface RestoreResult {
  /** People whose note or strength was written. */
  restored: number;
  /** People whose note here is as new as the file's, or newer, and was kept. */
  kept: number;
  /** People whose company and title were written. */
  rolesRestored: number;
  /** People whose role here is as new as the file's, or newer, and was kept. */
  rolesKept: number;
  /** Profile keys in the file that no imported export has, once each. Nothing is stored for them. */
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
    roles: db.all<BackupRole>(
      `SELECT c.profile_key AS profileKey, r.company, r.title, r.updated_at AS updatedAt
         FROM contact_roles r JOIN contacts c ON c.id = r.contact_id ORDER BY c.profile_key`,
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
  const rawRoles = raw.version === 1 ? [] : raw.roles;
  if (!Array.isArray(rawRoles)) throw damaged("missing a list");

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
  const roles = rawRoles.map((r: unknown, i): BackupRole => {
    const what = `role ${i + 1}`;
    if (!isObject(r)) throw damaged(what);
    const { profileKey, company, title, updatedAt } = r;
    if (typeof profileKey !== "string" || !PROFILE_KEY.test(profileKey)) throw damaged(what);
    if (company !== null && typeof company !== "string") throw damaged(what);
    if (title !== null && typeof title !== "string") throw damaged(what);
    if (!isTimestamp(updatedAt)) throw damaged(what);
    const cleanName = company === null ? null : checked(what, () => cleanCompany(company)).name;
    const cleanJob = title === null ? null : checked(what, () => cleanTitle(title));
    if (cleanName === null && cleanJob === null) throw damaged(what);
    return { profileKey, company: cleanName, title: cleanJob, updatedAt };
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
    roles,
    targets,
  };
}

/** Merge a notes file in one transaction: the newer note or role wins, and no target is removed. */
export function restoreBackup(
  db: SqlDatabase,
  text: string,
  now: Date = new Date(),
): RestoreResult {
  const backup = parseBackup(text);
  const latest = now.toISOString();
  // A date in the future would beat every later edit, so it counts as now.
  const capped = (at: string) => (at > latest ? latest : at);
  return db.transaction(() => {
    const result: RestoreResult = {
      restored: 0,
      kept: 0,
      rolesRestored: 0,
      rolesKept: 0,
      notFound: [],
      targetsAdded: 0,
    };
    const missing = new Set<string>();
    const contactId = (k: string) => {
      const id = db.get<{ id: number }>("SELECT id FROM contacts WHERE profile_key = $k", {
        k,
      })?.id;
      if (id === undefined) missing.add(k);
      return id;
    };
    for (const { profileKey, ...n } of backup.notes) {
      const id = contactId(profileKey);
      if (id === undefined) continue;
      const updatedAt = capped(n.updatedAt);
      const here = getNote(db, id);
      if (here && here.updatedAt >= updatedAt) {
        result.kept++;
        continue;
      }
      putNote(db, id, { ...n, updatedAt });
      result.restored++;
    }
    for (const { profileKey, ...r } of backup.roles) {
      const id = contactId(profileKey);
      if (id === undefined) continue;
      const updatedAt = capped(r.updatedAt);
      const here = getRole(db, id);
      if (here && here.updatedAt >= updatedAt) {
        result.rolesKept++;
        continue;
      }
      putRole(db, id, { ...r, updatedAt });
      result.rolesRestored++;
    }
    for (const t of backup.targets) {
      if (addTarget(db, t.name, new Date(t.createdAt)).added) result.targetsAdded++;
    }
    result.notFound = [...missing];
    return result;
  });
}
