// Notes, strengths, hand-entered roles, targets and the roles wanted there, people added by
// hand, fixed names, deletions, outreach, the pitch and applications as a JSON file: the part of
// the database that a LinkedIn export can't bring back.
import {
  type ApplicationChannel,
  type ApplicationPart,
  type ApplicationStage,
  getApplication,
  isApplicationStage,
  isChannel,
  isPart,
  putApplication,
} from "./applications";
import { cleanRole } from "./closeness";
import { RolodexError } from "./errors";
import { normalizeProfileUrl } from "./normalize";
import { cleanNote, getNote, isStrength, putNote } from "./notes";
import {
  addDays,
  cleanDay,
  cleanPitch,
  getOutreach,
  getPitch,
  isStage,
  type OutreachStage,
  putOutreach,
  setPitch,
} from "./outreach";
import { cleanHowKnown, cleanName, removeDeleted } from "./people";
import { getReconnectSkip, putReconnectSkip, SKIP_DAYS } from "./reconnect";
import { cleanCompany, cleanTitle, getRole, putRole } from "./roles";
import type { SqlDatabase } from "./sql";
import { addTarget, cleanTarget, getSearchRole, setSearchRole } from "./targets";
import { getHandSetDay, putLastInTouch } from "./touch";

export const BACKUP_FORMAT = "rolodex-notes";
export const BACKUP_VERSION = 8;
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

/** A person the user added by hand. */
interface BackupPerson {
  /** `person:<16 hex>` */
  profileKey: string;
  firstName: string | null;
  lastName: string | null;
  profileUrl: string | null;
  howKnown: string | null;
  addedAt: string;
}

/** Where asking someone for help stands (version 5). */
interface BackupOutreach {
  profileKey: string;
  stage: OutreachStage;
  company: string | null;
  startedOn: string;
  stageOn: string;
  followUpOn: string | null;
  updatedAt: string;
  events: { stage: OutreachStage; on: string }[];
}

/** A job application and the people linked to it, by key (version 6). */
interface BackupApplication {
  company: string;
  jobTitle: string | null;
  appliedOn: string;
  channel: ApplicationChannel;
  stage: ApplicationStage;
  stageOn: string;
  createdAt: string;
  updatedAt: string;
  events: { stage: ApplicationStage; on: string }[];
  people: { profileKey: string; part: ApplicationPart }[];
}

/** "Skip this week" on the reconnect list (version 7). Days are `YYYY-MM-DD`. */
interface BackupReconnectSkip {
  profileKey: string;
  skippedOn: string;
  untilDay: string;
}

/** The day the user set as last in touch (version 8): `YYYY-MM-DD`, keyed like notes. */
interface BackupLastInTouch {
  profileKey: string;
  day: string;
  updatedAt: string;
}

/** A name the user fixed for a contact from an export. */
interface BackupName {
  profileKey: string;
  firstName: string | null;
  lastName: string | null;
  updatedAt: string;
}

export interface NotesBackup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  notes: BackupNote[];
  /** Added in version 2; read as empty from a version 1 file. */
  roles: BackupRole[];
  /** `role` (version 4) is the role wanted at that company; null from an older file. */
  targets: { name: string; createdAt: string; role: string | null }[];
  /** The role wanted for the whole search. Version 4; null from an older file. */
  searchRole: string | null;
  /** Version 3 adds these four; read as empty from an older file. */
  people: BackupPerson[];
  names: BackupName[];
  /** One-way hashes of deleted people's keys and links, sorted. */
  deleted: string[];
  /** Pairs the user said are not the same person, by key. */
  notSame: { personKey: string; otherKey: string }[];
  /** Version 5 adds these two; read as empty from an older file. */
  outreach: BackupOutreach[];
  /** The user's pitch for drafts. */
  pitch: string | null;
  /** Version 6; read as empty from an older file. */
  applications: BackupApplication[];
  /** Version 7; read as empty from an older file. */
  reconnectSkips: BackupReconnectSkip[];
  /** Version 8; read as empty from an older file. */
  lastInTouch: BackupLastInTouch[];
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
  /** Targets whose role was written (they had none here). */
  rolesForTargets: number;
  /** The search-wide role was written (there was none here). */
  searchRoleRestored: boolean;
  /** Hand-added people written (none was here with that key). */
  peopleAdded: number;
  /** People here removed because the file lists them as deleted. */
  peopleDeleted: number;
  /** Fixed names written. */
  namesRestored: number;
  /** People whose outreach record was written. */
  outreachRestored: number;
  /** People whose outreach here is as new as the file's, or newer, and was kept. */
  outreachKept: number;
  /** The pitch was written (there was none here). */
  pitchRestored: boolean;
  /** Applications written: new here, or newer in the file. */
  applicationsRestored: number;
  /** Applications here as new as the file's, or newer, and kept. Their new stages and people are still added. */
  applicationsKept: number;
  /** Reconnect skips written: none here, or the file's lasts longer. */
  reconnectSkipsRestored: number;
  /** Last-in-touch days written: none here, or the file's is later. */
  lastInTouchRestored: number;
}

/** True when a notes file holds nothing the user entered, so there is nothing to keep. */
export function isEmptyBackup(b: NotesBackup): boolean {
  return (
    b.notes.length === 0 &&
    b.roles.length === 0 &&
    b.targets.length === 0 &&
    b.people.length === 0 &&
    b.names.length === 0 &&
    b.deleted.length === 0 &&
    b.notSame.length === 0 &&
    b.outreach.length === 0 &&
    b.applications.length === 0 &&
    b.reconnectSkips.length === 0 &&
    b.lastInTouch.length === 0 &&
    b.searchRole === null &&
    b.pitch === null
  );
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
    targets: db.all<{ name: string; createdAt: string; role: string | null }>(
      "SELECT name, created_at AS createdAt, role FROM targets ORDER BY name_norm",
    ),
    searchRole: getSearchRole(db),
    people: db.all<BackupPerson>(
      `SELECT profile_key AS profileKey, first_name AS firstName, last_name AS lastName,
              profile_url AS profileUrl, how_known AS howKnown, added_at AS addedAt
         FROM contacts WHERE added_at IS NOT NULL ORDER BY profile_key`,
    ),
    names: db.all<BackupName>(
      `SELECT profile_key AS profileKey, first_name AS firstName, last_name AS lastName,
              name_by_you_at AS updatedAt
         FROM contacts WHERE name_by_you_at IS NOT NULL AND added_at IS NULL ORDER BY profile_key`,
    ),
    deleted: db
      .all<{ h: string }>("SELECT key_hash AS h FROM deleted_people ORDER BY key_hash")
      .map((r) => r.h),
    notSame: db.all<{ personKey: string; otherKey: string }>(
      `SELECT person_key AS personKey, other_key AS otherKey FROM merge_dismissed
         ORDER BY person_key, other_key`,
    ),
    outreach: db
      .all<{ id: number; profileKey: string }>(
        `SELECT c.id, c.profile_key AS profileKey FROM outreach o JOIN contacts c ON c.id = o.contact_id
           ORDER BY c.profile_key`,
      )
      .map(({ id, profileKey }) => {
        const o = getOutreach(db, id) as NonNullable<ReturnType<typeof getOutreach>>;
        return { profileKey, ...o };
      }),
    pitch: getPitch(db),
    applications: db
      .all<{ id: number }>("SELECT id FROM applications ORDER BY applied_on, company_norm, id")
      .map(({ id }): BackupApplication => {
        const {
          id: _id,
          people: _people,
          ...a
        } = getApplication(db, id) as NonNullable<ReturnType<typeof getApplication>>;
        return {
          ...a,
          people: db.all<{ profileKey: string; part: ApplicationPart }>(
            `SELECT c.profile_key AS profileKey, p.part FROM application_people p
               JOIN contacts c ON c.id = p.contact_id
              WHERE p.application_id = $id ORDER BY c.profile_key, p.part`,
            { id },
          ),
        };
      }),
    reconnectSkips: db.all<BackupReconnectSkip>(
      `SELECT c.profile_key AS profileKey, s.skipped_on AS skippedOn, s.until_day AS untilDay
         FROM reconnect_skips s JOIN contacts c ON c.id = s.contact_id ORDER BY c.profile_key`,
    ),
    lastInTouch: db.all<BackupLastInTouch>(
      `SELECT c.profile_key AS profileKey, l.day, l.updated_at AS updatedAt
         FROM last_in_touch l JOIN contacts c ON c.id = l.contact_id ORDER BY c.profile_key`,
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

const PROFILE_KEY = /^(?:linkedin\.com\/in\/[^\s/?#]+|noprofile:[0-9a-f]{16}|person:[0-9a-f]{16})$/;
const PERSON_KEY = /^person:[0-9a-f]{16}$/;
const HASH = /^[0-9a-f]{64}$/;
/** A key from the file that an export gives: no `person:` key outside `people`. */
const isExportKey = (k: unknown): k is string =>
  typeof k === "string" && PROFILE_KEY.test(k) && !PERSON_KEY.test(k);
const isKey = (k: unknown): k is string => typeof k === "string" && PROFILE_KEY.test(k);
const textOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";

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
  const v3 = raw.version >= 3;
  const v4 = raw.version >= 4;
  const v5 = raw.version >= 5;
  const v6 = raw.version >= 6;
  const v7 = raw.version >= 7;
  const v8 = raw.version >= 8;
  const rawPeople = v3 ? raw.people : [];
  const rawNames = v3 ? raw.names : [];
  const rawDeleted = v3 ? raw.deleted : [];
  const rawNotSame = v3 ? raw.notSame : [];
  const rawOutreach = v5 ? raw.outreach : [];
  const rawApplications = v6 ? raw.applications : [];
  const rawSkips = v7 ? raw.reconnectSkips : [];
  const rawTouch = v8 ? raw.lastInTouch : [];
  for (const list of [
    rawPeople,
    rawNames,
    rawDeleted,
    rawNotSame,
    rawOutreach,
    rawApplications,
    rawSkips,
    rawTouch,
  ]) {
    if (!Array.isArray(list)) throw damaged("missing a list");
  }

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
    const role = v4 ? t.role : null;
    if (typeof name !== "string" || !isTimestamp(createdAt)) throw damaged(what);
    if (!textOrNull(role)) throw damaged(what);
    return {
      name: checked(what, () => cleanTarget(name)).name,
      createdAt,
      role: role === null ? null : checked(what, () => cleanRole(role)),
    };
  });
  const rawSearchRole = v4 ? raw.searchRole : null;
  if (!textOrNull(rawSearchRole)) throw damaged("search role");
  const searchRole =
    rawSearchRole === null ? null : checked("search role", () => cleanRole(rawSearchRole));
  const people = (rawPeople as unknown[]).map((p, i): BackupPerson => {
    const what = `person ${i + 1}`;
    if (!isObject(p)) throw damaged(what);
    const { profileKey, firstName, lastName, profileUrl, howKnown, addedAt } = p;
    if (typeof profileKey !== "string" || !PERSON_KEY.test(profileKey)) throw damaged(what);
    if (!textOrNull(firstName) || !textOrNull(lastName)) throw damaged(what);
    if (!textOrNull(profileUrl) || !textOrNull(howKnown) || !isTimestamp(addedAt)) {
      throw damaged(what);
    }
    const name = checked(what, () => cleanName(firstName ?? "", lastName ?? ""));
    let url: string | null = null;
    if (profileUrl !== null) {
      url = normalizeProfileUrl(profileUrl);
      if (url === null) throw damaged(what);
    }
    const how = howKnown === null ? null : checked(what, () => cleanHowKnown(howKnown));
    return {
      profileKey,
      firstName: name.first,
      lastName: name.last,
      profileUrl: url,
      howKnown: how,
      addedAt,
    };
  });
  const names = (rawNames as unknown[]).map((n, i): BackupName => {
    const what = `name ${i + 1}`;
    if (!isObject(n)) throw damaged(what);
    const { profileKey, firstName, lastName, updatedAt } = n;
    if (!isExportKey(profileKey) || !isTimestamp(updatedAt)) throw damaged(what);
    if (!textOrNull(firstName) || !textOrNull(lastName)) throw damaged(what);
    const name = checked(what, () => cleanName(firstName ?? "", lastName ?? ""));
    return { profileKey, firstName: name.first, lastName: name.last, updatedAt };
  });
  const deleted = (rawDeleted as unknown[]).map((h, i) => {
    if (typeof h !== "string" || !HASH.test(h)) throw damaged(`deleted person ${i + 1}`);
    return h;
  });
  const notSame = (rawNotSame as unknown[]).map((p, i) => {
    const what = `not-same pair ${i + 1}`;
    if (!isObject(p)) throw damaged(what);
    const { personKey, otherKey } = p;
    if (typeof personKey !== "string" || !PERSON_KEY.test(personKey) || !isKey(otherKey)) {
      throw damaged(what);
    }
    if (personKey === otherKey) throw damaged(what);
    return { personKey, otherKey };
  });
  const outreach = (rawOutreach as unknown[]).map((o, i): BackupOutreach => {
    const what = `outreach ${i + 1}`;
    if (!isObject(o)) throw damaged(what);
    const { profileKey, stage, company, startedOn, stageOn, followUpOn, updatedAt, events } = o;
    if (!isKey(profileKey) || !isStage(stage) || !isTimestamp(updatedAt)) throw damaged(what);
    if (!textOrNull(company) || !textOrNull(followUpOn) || !Array.isArray(events)) {
      throw damaged(what);
    }
    if (typeof startedOn !== "string" || typeof stageOn !== "string") throw damaged(what);
    const day = (d: string) => checked(what, () => cleanDay(d));
    return {
      profileKey,
      stage,
      company: company === null ? null : checked(what, () => cleanCompany(company)).name,
      startedOn: day(startedOn),
      stageOn: day(stageOn),
      followUpOn: followUpOn === null ? null : day(followUpOn),
      updatedAt,
      events: events.map((e: unknown) => {
        if (!isObject(e) || !isStage(e.stage) || typeof e.on !== "string") throw damaged(what);
        return { stage: e.stage, on: day(e.on) };
      }),
    };
  });
  const rawPitch = v5 ? raw.pitch : null;
  if (!textOrNull(rawPitch)) throw damaged("pitch");
  const pitch = rawPitch === null ? null : checked("pitch", () => cleanPitch(rawPitch));
  const applications = (rawApplications as unknown[]).map((a, i): BackupApplication => {
    const what = `application ${i + 1}`;
    if (!isObject(a)) throw damaged(what);
    const { company, jobTitle, appliedOn, channel, stage, stageOn, createdAt, updatedAt } = a;
    const { events, people } = a;
    if (typeof company !== "string" || !textOrNull(jobTitle)) throw damaged(what);
    if (typeof appliedOn !== "string" || typeof stageOn !== "string") throw damaged(what);
    if (!isChannel(channel) || !isApplicationStage(stage)) throw damaged(what);
    if (!isTimestamp(createdAt) || !isTimestamp(updatedAt)) throw damaged(what);
    if (!Array.isArray(events) || !Array.isArray(people)) throw damaged(what);
    const day = (d: string) => checked(what, () => cleanDay(d));
    return {
      company: checked(what, () => cleanCompany(company)).name,
      jobTitle: jobTitle === null ? null : checked(what, () => cleanTitle(jobTitle)),
      appliedOn: day(appliedOn),
      channel,
      stage,
      stageOn: day(stageOn),
      createdAt,
      updatedAt,
      events: events.map((e: unknown) => {
        if (!isObject(e) || !isApplicationStage(e.stage) || typeof e.on !== "string") {
          throw damaged(what);
        }
        return { stage: e.stage, on: day(e.on) };
      }),
      people: people.map((p: unknown) => {
        if (!isObject(p) || !isKey(p.profileKey) || !isPart(p.part)) throw damaged(what);
        return { profileKey: p.profileKey, part: p.part };
      }),
    };
  });
  const reconnectSkips = (rawSkips as unknown[]).map((s, i): BackupReconnectSkip => {
    const what = `reconnect skip ${i + 1}`;
    if (!isObject(s)) throw damaged(what);
    const { profileKey, skippedOn, untilDay } = s;
    if (!isKey(profileKey) || typeof skippedOn !== "string" || typeof untilDay !== "string") {
      throw damaged(what);
    }
    const day = (d: string) => checked(what, () => cleanDay(d));
    const on = day(skippedOn);
    const until = day(untilDay);
    // A skip lasts SKIP_DAYS; a longer one would hide the person for good.
    if (until <= on || until > addDays(on, SKIP_DAYS)) throw damaged(what);
    return { profileKey, skippedOn: on, untilDay: until };
  });
  const lastInTouch = (rawTouch as unknown[]).map((t, i): BackupLastInTouch => {
    const what = `last in touch ${i + 1}`;
    if (!isObject(t)) throw damaged(what);
    const { profileKey, day, updatedAt } = t;
    if (!isKey(profileKey) || typeof day !== "string" || !isTimestamp(updatedAt)) {
      throw damaged(what);
    }
    return { profileKey, day: checked(what, () => cleanDay(day)), updatedAt };
  });
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: raw.exportedAt,
    notes,
    roles,
    targets,
    searchRole,
    people,
    names,
    deleted: [...new Set(deleted)].sort(),
    notSame,
    outreach,
    pitch,
    applications,
    reconnectSkips,
    lastInTouch,
  };
}

/**
 * Merge a notes file in one transaction. Deletions first (so a deleted person stays deleted),
 * then hand-added people, fixed names, not-same pairs, notes, roles and targets. The newer
 * note, role or name wins; no target or hand-added person here is removed or overwritten.
 * A role wanted (for a target, or the whole search) is written only where there is none.
 */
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
      rolesForTargets: 0,
      searchRoleRestored: false,
      peopleAdded: 0,
      peopleDeleted: 0,
      namesRestored: 0,
      outreachRestored: 0,
      outreachKept: 0,
      pitchRestored: false,
      applicationsRestored: 0,
      applicationsKept: 0,
      reconnectSkipsRestored: 0,
      lastInTouchRestored: 0,
    };
    const missing = new Set<string>();
    const contactId = (k: string) => {
      const id = db.get<{ id: number }>("SELECT id FROM contacts WHERE profile_key = $k", {
        k,
      })?.id;
      if (id === undefined) missing.add(k);
      return id;
    };
    if (backup.deleted.length > 0) {
      const at = latest;
      for (const h of backup.deleted) {
        db.run("INSERT OR IGNORE INTO deleted_people (key_hash, deleted_at) VALUES ($h, $at)", {
          h,
          at,
        });
      }
      result.peopleDeleted = removeDeleted(db, new Set(backup.deleted));
    }
    for (const p of backup.people) {
      if (db.get("SELECT 1 FROM contacts WHERE profile_key = $k", { k: p.profileKey })) continue;
      db.run(
        `INSERT INTO contacts (profile_key, profile_url, first_name, last_name, is_connection,
                               added_at, how_known)
           VALUES ($key, $url, $first, $last, 0, $at, $how)`,
        {
          key: p.profileKey,
          url: p.profileUrl,
          first: p.firstName,
          last: p.lastName,
          at: capped(p.addedAt),
          how: p.howKnown,
        },
      );
      result.peopleAdded++;
    }
    for (const n of backup.names) {
      const id = contactId(n.profileKey);
      if (id === undefined) continue;
      const updatedAt = capped(n.updatedAt);
      const here = db.get<{ at: string | null }>(
        "SELECT name_by_you_at AS at FROM contacts WHERE id = $id",
        { id },
      );
      if (here?.at && here.at >= updatedAt) continue;
      db.run(
        "UPDATE contacts SET first_name = $first, last_name = $last, name_by_you_at = $at WHERE id = $id",
        { id, first: n.firstName, last: n.lastName, at: updatedAt },
      );
      result.namesRestored++;
    }
    for (const p of backup.notSame) {
      db.run(
        `INSERT OR IGNORE INTO merge_dismissed (person_key, other_key, dismissed_at)
           VALUES ($p, $o, $at)`,
        { p: p.personKey, o: p.otherKey, at: latest },
      );
    }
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
      const { target, added } = addTarget(db, t.name, new Date(t.createdAt));
      if (added) result.targetsAdded++;
      if (t.role !== null && target.role === null) {
        db.run("UPDATE targets SET role = $role WHERE id = $id", { role: t.role, id: target.id });
        result.rolesForTargets++;
      }
    }
    if (backup.searchRole !== null && getSearchRole(db) === null) {
      setSearchRole(db, backup.searchRole); // one statement, no transaction of its own
      result.searchRoleRestored = true;
    }
    for (const { profileKey, events, ...o } of backup.outreach) {
      const id = contactId(profileKey);
      if (id === undefined) continue;
      const updatedAt = capped(o.updatedAt);
      const here = getOutreach(db, id);
      if (here && here.updatedAt >= updatedAt) {
        // Keep this record, but add any stage changes it doesn't have yet.
        putOutreach(db, id, { ...here, events });
        result.outreachKept++;
        continue;
      }
      putOutreach(db, id, { ...o, updatedAt, events });
      result.outreachRestored++;
    }
    if (backup.pitch !== null && getPitch(db) === null) {
      setPitch(db, backup.pitch); // one statement, no transaction of its own
      result.pitchRestored = true;
    }
    for (const { people, events, ...a } of backup.applications) {
      // Same company, job and day: the same application, whatever its id here.
      const links = people.flatMap(({ profileKey, part }) => {
        const id = contactId(profileKey);
        return id === undefined ? [] : [{ contactId: id, part }];
      });
      const norm = cleanCompany(a.company).norm;
      const here = db.get<{ id: number; updatedAt: string }>(
        `SELECT id, updated_at AS updatedAt FROM applications
          WHERE company_norm = $norm AND job_title IS $title AND applied_on = $on`,
        { norm, title: a.jobTitle, on: a.appliedOn },
      );
      const updatedAt = capped(a.updatedAt);
      if (here && here.updatedAt >= updatedAt) {
        // Keep this application, but add any stage changes and people it doesn't have yet.
        const kept = getApplication(db, here.id) as NonNullable<ReturnType<typeof getApplication>>;
        putApplication(db, { ...kept, companyNorm: norm, events, people: links });
        result.applicationsKept++;
        continue;
      }
      putApplication(db, {
        ...a,
        id: here?.id,
        companyNorm: norm,
        createdAt: capped(a.createdAt),
        updatedAt,
        events,
        people: links,
      });
      result.applicationsRestored++;
    }
    for (const { profileKey, ...s } of backup.reconnectSkips) {
      const id = contactId(profileKey);
      if (id === undefined) continue;
      const here = getReconnectSkip(db, id);
      if (here && here.untilDay >= s.untilDay) continue;
      putReconnectSkip(db, id, s);
      result.reconnectSkipsRestored++;
    }
    for (const { profileKey, ...t } of backup.lastInTouch) {
      const id = contactId(profileKey);
      if (id === undefined) continue;
      // The later day wins, as in a merge.
      const here = getHandSetDay(db, id);
      if (here && here.day >= t.day) continue;
      putLastInTouch(db, id, { day: t.day, updatedAt: capped(t.updatedAt) });
      result.lastInTouchRestored++;
    }
    result.notFound = [...missing];
    return result;
  });
}
