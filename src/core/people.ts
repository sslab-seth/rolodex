// People the user adds, edits, merges and deletes. Rolodex never merges or deletes
// on its own: it suggests likely duplicates, and the user confirms each change.

import { type ApplicationPart, type ApplicationRow, applicationsFor } from "./applications";
import { PersonExistsError, RolodexError, UsageError } from "./errors";
import { sha256Hex } from "./hash";
import { displayName, nameKey, normalizeProfileUrl } from "./normalize";
import { type ContactNote, cleanNote, getNote, putNote } from "./notes";
import { getOutreach, type Outreach, putOutreach } from "./outreach";
import { type ContactDetail, showById } from "./queries";
import { getReconnectSkip, putReconnectSkip, type ReconnectSkip } from "./reconnect";
import { type ContactRole, cleanCompany, cleanTitle, getRole, oneLine, putRole } from "./roles";
import type { SqlDatabase } from "./sql";
import { getHandSetDay, type HandSetDay, putLastInTouch } from "./touch";

export { nameKey } from "./normalize";

export const MAX_NAME_CHARS = 100;
export const MAX_HOW_KNOWN_CHARS = 200;

/** Every table with a `contact_id`. A feature that adds one adds it here. */
export const CONTACT_TABLES: readonly string[] = [
  "interactions",
  "employment_observations",
  "contact_notes",
  "contact_roles",
  "outreach",
  "outreach_events",
  "application_people",
  "reconnect_skips",
  "last_in_touch",
];

/** Prefix of a hand-added person's `profile_key`. */
export const PERSON_KEY_PREFIX = "person:";

export interface NewPerson {
  first: string;
  last: string;
  profileUrl?: string | null;
  howKnown?: string | null;
  company?: string | null;
  title?: string | null;
}

export interface PersonChange {
  first?: string;
  last?: string;
  profileUrl?: string | null;
  howKnown?: string | null;
}

export interface MergeSuggestion {
  /** Always added by the user; the one a merge removes. */
  person: { id: number; name: string; profileUrl: string | null; company: string | null };
  /** The one a merge keeps. */
  other: {
    id: number;
    name: string;
    profileUrl: string | null;
    company: string | null;
    addedByYou: boolean;
  };
  reason: "same-profile" | "same-name";
}

/** An application in a person's record: what it is and the parts they played. */
export type PersonApplication = Omit<ApplicationRow, "people" | "open"> & {
  parts: ApplicationPart[];
};

export interface PersonRecord {
  format: "rolodex-person";
  version: 5;
  exportedAt: string;
  contact: Omit<ContactDetail, "estimate" | "history" | "outreach">;
  /** Stages and dates of asking them for help (version 2). */
  outreach: Outreach | null;
  history: ContactDetail["history"];
  /** Applications they are linked to, with the parts they played (version 3). */
  applications: PersonApplication[];
  /** Skipped on the reconnect list, as stored (version 4); it may have expired. */
  reconnectSkip: ReconnectSkip | null;
  /** The day you set as last in touch, as stored (version 5). */
  lastInTouch: HandSetDay | null;
  interactions: { kind: string; direction: string; occurredAt: string }[];
}

type PersonRow = {
  id: number;
  profile_key: string;
  profile_url: string | null;
  first_name: string | null;
  last_name: string | null;
  how_known: string | null;
  added_at: string | null;
};

const SQL_PERSON = `SELECT id, profile_key, profile_url, first_name, last_name, how_known, added_at
  FROM contacts WHERE id = $id`;

function personRow(db: SqlDatabase, id: number): PersonRow {
  const row = db.get<PersonRow>(SQL_PERSON, { id });
  if (!row) throw new RolodexError("no such contact", "CONTACT_NOT_FOUND");
  return row;
}

const nameOf = (r: PersonRow) => displayName(r.first_name, r.last_name, r.profile_url);

/** A first and last name, each on one line or null. Throws when both are blank or one is too long. */
export function cleanName(
  first: string,
  last: string,
): { first: string | null; last: string | null } {
  const f = oneLine(first);
  const l = oneLine(last);
  if (f === "" && l === "") throw new UsageError("a name is needed", "NAME_REQUIRED");
  if (f.length > MAX_NAME_CHARS || l.length > MAX_NAME_CHARS) {
    throw new UsageError("a name is too long", "NAME_TOO_LONG");
  }
  return { first: f === "" ? null : f, last: l === "" ? null : l };
}

/** How the user knows someone, on one line, or null when blank. */
export function cleanHowKnown(raw: string): string | null {
  const s = oneLine(raw);
  if (s.length > MAX_HOW_KNOWN_CHARS)
    throw new UsageError("how you know them is too long", "HOW_KNOWN_TOO_LONG");
  return s === "" ? null : s;
}

/** A profile link as stored, null for none. Throws when it isn't a LinkedIn profile link. */
function cleanLink(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw.trim() === "") return null;
  const url = normalizeProfileUrl(raw);
  if (!url) throw new UsageError("that isn't a LinkedIn profile link", "NOT_A_PROFILE_LINK");
  return url;
}

/** Another contact whose key or link is this link, if any. */
function holderOf(db: SqlDatabase, url: string, except = 0): number | null {
  return (
    db.get<{ id: number }>(
      `SELECT id FROM contacts WHERE (profile_key = $u OR profile_url = $u) AND id <> $except
         ORDER BY id LIMIT 1`,
      { u: url, except },
    )?.id ?? null
  );
}

function newPersonKey(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return PERSON_KEY_PREFIX + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function isAddedByYou(db: SqlDatabase, id: number): boolean {
  return db.get("SELECT 1 FROM contacts WHERE id = $id AND added_at IS NOT NULL", { id }) !== null;
}

/** Add a person by hand. Returns the new id. Throws `PERSON_EXISTS` for a link already in rolodex. */
export function addPerson(db: SqlDatabase, input: NewPerson, now: Date = new Date()): number {
  const name = cleanName(input.first, input.last);
  const url = cleanLink(input.profileUrl);
  const howKnown = input.howKnown == null ? null : cleanHowKnown(input.howKnown);
  const company =
    input.company == null || oneLine(input.company) === ""
      ? null
      : cleanCompany(input.company).name;
  const title = input.title == null ? null : cleanTitle(input.title);
  const at = now.toISOString();
  return db.transaction(() => {
    if (url) {
      const existing = holderOf(db, url);
      if (existing !== null) throw new PersonExistsError(existing);
    }
    const id = (
      db.get<{ id: number }>(
        `INSERT INTO contacts (profile_key, profile_url, first_name, last_name, is_connection,
                               added_at, how_known)
           VALUES ($key, $url, $first, $last, 0, $at, $how) RETURNING id`,
        {
          key: newPersonKey(),
          url,
          first: name.first,
          last: name.last,
          at,
          how: howKnown,
        },
      ) as { id: number }
    ).id;
    if (company !== null || title !== null) putRole(db, id, { company, title, updatedAt: at });
    return id;
  });
}

/**
 * Change a person's name (anyone; no later import changes it), a hand-added person's link, or
 * how the user knows them (anyone who has it: a merge can move it onto an export contact).
 * A field left out keeps its value.
 */
export function editPerson(
  db: SqlDatabase,
  id: number,
  change: PersonChange,
  now: Date = new Date(),
): void {
  const howKnown =
    change.howKnown === undefined
      ? undefined
      : change.howKnown === null
        ? null
        : cleanHowKnown(change.howKnown);
  const url = change.profileUrl === undefined ? undefined : cleanLink(change.profileUrl);
  db.transaction(() => {
    const row = personRow(db, id);
    // A merge can leave how-you-know on an export contact; it stays editable there.
    const howAllowed = row.added_at !== null || row.how_known !== null;
    if ((url !== undefined && row.added_at === null) || (howKnown !== undefined && !howAllowed)) {
      throw new UsageError("only people you added can have that changed", "ONLY_ADDED_BY_YOU");
    }
    const sets: string[] = [];
    const params: Record<string, string | number | null> = { id };
    if (change.first !== undefined || change.last !== undefined) {
      const name = cleanName(
        change.first ?? row.first_name ?? "",
        change.last ?? row.last_name ?? "",
      );
      if (name.first !== row.first_name || name.last !== row.last_name) {
        sets.push("first_name = $first", "last_name = $last", "name_by_you_at = $at");
        Object.assign(params, { first: name.first, last: name.last, at: now.toISOString() });
      }
    }
    if (url !== undefined && url !== row.profile_url) {
      if (url !== null) {
        const existing = holderOf(db, url, id);
        if (existing !== null) throw new PersonExistsError(existing);
      }
      sets.push("profile_url = $url");
      params.url = url;
    }
    if (howKnown !== undefined && howKnown !== row.how_known) {
      sets.push("how_known = $how");
      params.how = howKnown;
    }
    if (sets.length > 0) db.run(`UPDATE contacts SET ${sets.join(", ")} WHERE id = $id`, params);
  });
}

/** The hashes of deleted people's keys and links. */
export function deletedKeys(db: SqlDatabase): Set<string> {
  return new Set(db.all<{ h: string }>("SELECT key_hash AS h FROM deleted_people").map((r) => r.h));
}

/** True if this key or link belongs to a deleted person. */
export const isDeletedKey = (set: ReadonlySet<string>, key: string): boolean =>
  set.size > 0 && set.has(sha256Hex(key));

/** Remove everything about a contact (no tombstone). Inside a transaction. */
function removeContact(db: SqlDatabase, row: PersonRow): void {
  for (const table of CONTACT_TABLES) {
    db.run(`DELETE FROM ${table} WHERE contact_id = $id`, { id: row.id });
  }
  db.run("DELETE FROM contacts WHERE id = $id", { id: row.id });
  db.run("DELETE FROM merge_dismissed WHERE person_key = $k OR other_key = $k", {
    k: row.profile_key,
  });
}

/** Hashes that mark a contact as deleted: its LinkedIn key and its link. */
export function deletionHashes(profileKey: string, profileUrl: string | null): string[] {
  const out = new Set<string>();
  if (!profileKey.startsWith(PERSON_KEY_PREFIX)) out.add(sha256Hex(profileKey));
  if (profileUrl) out.add(sha256Hex(profileUrl));
  return [...out];
}

/** True if the user deleted the person with this profile link (imports skip that link). */
export function isDeletedLink(db: SqlDatabase, profileUrl: string): boolean {
  const url = normalizeProfileUrl(profileUrl);
  return (
    url !== null &&
    db.get("SELECT 1 FROM deleted_people WHERE key_hash = $h", { h: sha256Hex(url) }) !== null
  );
}

/** Remove every contact whose key or link hash is in `hashes` (a restored deletion list). */
export function removeDeleted(db: SqlDatabase, hashes: ReadonlySet<string>): number {
  if (hashes.size === 0) return 0;
  let removed = 0;
  for (const row of db.all<PersonRow>(
    "SELECT id, profile_key, profile_url, first_name, last_name, how_known, added_at FROM contacts",
  )) {
    if (deletionHashes(row.profile_key, row.profile_url).some((h) => hashes.has(h))) {
      removeContact(db, row);
      removed++;
    }
  }
  return removed;
}

/** Delete a person and everything about them. Later imports skip them. */
export function deletePerson(
  db: SqlDatabase,
  id: number,
  now: Date = new Date(),
): { name: string } {
  return db.transaction(() => {
    const row = personRow(db, id);
    removeContact(db, row);
    for (const h of deletionHashes(row.profile_key, row.profile_url)) {
      db.run("INSERT OR IGNORE INTO deleted_people (key_hash, deleted_at) VALUES ($h, $at)", {
        h,
        at: now.toISOString(),
      });
    }
    return { name: nameOf(row) };
  });
}

/** Let later imports bring back a person deleted earlier. True if a deletion was lifted. */
export function undeletePerson(db: SqlDatabase, profileUrl: string): boolean {
  const url = cleanLink(profileUrl);
  if (url === null)
    throw new UsageError("that isn't a LinkedIn profile link", "NOT_A_PROFILE_LINK");
  return (
    db.run("DELETE FROM deleted_people WHERE key_hash = $h", { h: sha256Hex(url) }).changes > 0
  );
}

type Candidate = {
  id: number;
  profile_key: string;
  profile_url: string | null;
  first_name: string | null;
  last_name: string | null;
  added_at: string | null;
};

/** Of two contacts, the one a merge keeps: the export contact, else the one added first. */
const keeps = (a: Candidate | PersonRow, b: Candidate | PersonRow) => {
  if (a.added_at === null && b.added_at !== null) return a;
  if (b.added_at === null && a.added_at !== null) return b;
  return a.id < b.id ? a : b;
};

/**
 * Likely duplicates involving a hand-added person: the same LinkedIn link, or the same
 * full name. Two export contacts are never suggested. Pairs the user dismissed are left out.
 */
export function mergeSuggestions(
  db: SqlDatabase,
  opts: { contactId?: number } = {},
): MergeSuggestion[] {
  const all = db.all<Candidate>(
    "SELECT id, profile_key, profile_url, first_name, last_name, added_at FROM contacts",
  );
  const hand = all.filter((c) => c.added_at !== null);
  if (hand.length === 0) return [];

  const byLink = new Map<string, Candidate[]>();
  const byName = new Map<string, Candidate[]>();
  const push = (m: Map<string, Candidate[]>, k: string, c: Candidate) => {
    const list = m.get(k);
    if (list) {
      if (!list.includes(c)) list.push(c);
    } else m.set(k, [c]);
  };
  for (const c of all) {
    if (!c.profile_key.startsWith(PERSON_KEY_PREFIX)) push(byLink, c.profile_key, c);
    if (c.profile_url) push(byLink, c.profile_url, c);
    const n = nameKey(c.first_name, c.last_name);
    if (n !== "") push(byName, n, c);
  }
  const dismissed = new Set(
    db
      .all<{ a: string; b: string }>("SELECT person_key AS a, other_key AS b FROM merge_dismissed")
      .flatMap((r) => [`${r.a}\n${r.b}`, `${r.b}\n${r.a}`]),
  );

  const pairs = new Map<
    string,
    { kept: Candidate; removed: Candidate; reason: MergeSuggestion["reason"] }
  >();
  const consider = (h: Candidate, o: Candidate, reason: MergeSuggestion["reason"]) => {
    if (o.id === h.id) return;
    if (dismissed.has(`${h.profile_key}\n${o.profile_key}`)) return;
    const k = h.id < o.id ? `${h.id}-${o.id}` : `${o.id}-${h.id}`;
    const had = pairs.get(k);
    if (had && (had.reason === "same-profile" || reason === "same-name")) return;
    const kept = keeps(h, o);
    pairs.set(k, { kept, removed: kept === h ? o : h, reason });
  };
  for (const h of hand) {
    if (h.profile_url)
      for (const o of byLink.get(h.profile_url) ?? []) consider(h, o, "same-profile");
    const n = nameKey(h.first_name, h.last_name);
    if (n !== "") for (const o of byName.get(n) ?? []) consider(h, o, "same-name");
  }

  const companies = new Map(
    db
      .all<{ id: number; company: string | null }>(
        "SELECT contact_id AS id, company FROM current_employment",
      )
      .map((r) => [r.id, r.company]),
  );
  const brief = (c: Candidate) => ({
    id: c.id,
    name: displayName(c.first_name, c.last_name, c.profile_url),
    profileUrl: c.profile_url,
    company: companies.get(c.id) ?? null,
  });
  return [...pairs.values()]
    .filter(
      (p) =>
        opts.contactId === undefined ||
        p.kept.id === opts.contactId ||
        p.removed.id === opts.contactId,
    )
    .map(
      (p): MergeSuggestion => ({
        person: brief(p.removed),
        other: { ...brief(p.kept), addedByYou: p.kept.added_at !== null },
        reason: p.reason,
      }),
    )
    .sort(
      (a, b) =>
        (a.reason === b.reason ? 0 : a.reason === "same-profile" ? -1 : 1) ||
        a.person.name.localeCompare(b.person.name) ||
        a.person.id - b.person.id ||
        a.other.id - b.other.id,
    );
}

/** Two ids as rows, refusing a merge that isn't allowed. Kept first. */
function mergePair(db: SqlDatabase, aId: number, bId: number): [PersonRow, PersonRow] {
  if (aId === bId) throw new UsageError("that is the same person twice");
  const a = personRow(db, aId);
  const b = personRow(db, bId);
  if (a.added_at === null && b.added_at === null) {
    throw new UsageError("only people you added can be merged", "MERGE_NOT_ALLOWED");
  }
  const kept = keeps(a, b) as PersonRow;
  return kept === a ? [a, b] : [b, a];
}

/** What a merge of two people would do, without changing anything. */
export interface MergePreview {
  kept: { id: number; name: string; addedByYou: boolean };
  removed: { id: number; name: string };
  /** Rows that move from the removed person to the kept one, by table. */
  moves: Record<string, number>;
}

export function previewMerge(db: SqlDatabase, aId: number, bId: number): MergePreview {
  const [kept, other] = mergePair(db, aId, bId);
  const moves: Record<string, number> = {};
  for (const table of CONTACT_TABLES) {
    const n = (
      db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE contact_id = $id`, {
        id: other.id,
      }) as { n: number }
    ).n;
    if (n > 0) moves[table] = n;
  }
  return {
    kept: { id: kept.id, name: nameOf(kept), addedByYou: kept.added_at !== null },
    removed: { id: other.id, name: nameOf(other) },
    moves,
  };
}

const newer = <T extends { updatedAt: string }>(a: T | null, b: T | null): T | null =>
  a === null ? b : b === null ? a : b.updatedAt > a.updatedAt ? b : a;

/**
 * Merge two people, at least one of them added by hand. Keeps the export contact, else the
 * one added first, whatever order the ids come in. Refuses, changing nothing, when the
 * combined note or how-you-know would be too long.
 */
export function mergePeople(
  db: SqlDatabase,
  aId: number,
  bId: number,
  now: Date = new Date(),
): { keptId: number; name: string } {
  return db.transaction(() => {
    const [kept, other] = mergePair(db, aId, bId);

    // Read both sides and build the result before writing anything.
    const nk = getNote(db, kept.id);
    const no = getNote(db, other.id);
    let note: ContactNote | null = null;
    if (nk || no) {
      const text = [nk?.note, no?.note].filter((s): s is string => !!s).join("\n\n");
      const later = newer(nk, no);
      const earlier = later === nk ? no : nk;
      note = {
        note: cleanNote(text), // throws NOTE_TOO_LONG over the limit
        strength: later?.strength ?? earlier?.strength ?? null,
        updatedAt: now.toISOString(),
      };
    }
    const role: ContactRole | null = newer(getRole(db, kept.id), getRole(db, other.id));
    const reach = newer(getOutreach(db, kept.id), getOutreach(db, other.id));
    const skips = [getReconnectSkip(db, kept.id), getReconnectSkip(db, other.id)];
    const skip = skips.reduce<ReconnectSkip | null>(
      (a, b) => (a === null ? b : b === null ? a : b.untilDay > a.untilDay ? b : a),
      null,
    );
    const days = [getHandSetDay(db, kept.id), getHandSetDay(db, other.id)];
    const touch = days.reduce<HandSetDay | null>(
      (a, b) => (a === null ? b : b === null ? a : b.day > a.day ? b : a),
      null,
    );
    const how = [kept.how_known, other.how_known].filter((s): s is string => !!s).join("; ");
    if (how.length > MAX_HOW_KNOWN_CHARS)
      throw new UsageError("how you know them is too long", "HOW_KNOWN_TOO_LONG");

    db.run("DELETE FROM contact_notes WHERE contact_id IN ($a, $b)", { a: kept.id, b: other.id });
    db.run("DELETE FROM contact_roles WHERE contact_id IN ($a, $b)", { a: kept.id, b: other.id });
    db.run("DELETE FROM outreach WHERE contact_id IN ($a, $b)", { a: kept.id, b: other.id });
    db.run("DELETE FROM reconnect_skips WHERE contact_id IN ($a, $b)", { a: kept.id, b: other.id });
    db.run("DELETE FROM last_in_touch WHERE contact_id IN ($a, $b)", { a: kept.id, b: other.id });
    if (note) putNote(db, kept.id, note);
    if (role) putRole(db, kept.id, role);
    // The other person's events move with the loop below; the unique index drops duplicates.
    if (reach) putOutreach(db, kept.id, { ...reach, events: [] });
    if (skip) putReconnectSkip(db, kept.id, skip);
    if (touch) putLastInTouch(db, kept.id, touch);
    for (const table of CONTACT_TABLES) {
      db.run(`UPDATE OR IGNORE ${table} SET contact_id = $k WHERE contact_id = $o`, {
        k: kept.id,
        o: other.id,
      });
    }
    db.run(
      "UPDATE contacts SET how_known = $how, profile_url = COALESCE(profile_url, $url) WHERE id = $id",
      { id: kept.id, how: how === "" ? null : how, url: other.profile_url },
    );
    removeContact(db, other);
    return { keptId: kept.id, name: nameOf(kept) };
  });
}

/** Mark two people as not the same person, so the pair is never suggested again. */
export function dismissMerge(
  db: SqlDatabase,
  aId: number,
  bId: number,
  now: Date = new Date(),
): void {
  db.transaction(() => {
    const [kept, other] = mergePair(db, aId, bId);
    db.run(
      `INSERT OR IGNORE INTO merge_dismissed (person_key, other_key, dismissed_at)
         VALUES ($p, $o, $at)`,
      { p: other.profile_key, o: kept.profile_key, at: now.toISOString() },
    );
  });
}

/** Everything rolodex holds about one person, for the user to keep. Includes the email. */
export function personRecord(
  db: SqlDatabase,
  id: number,
  now: Date = new Date(),
): PersonRecord | null {
  const found = showById(db, id, { now });
  if (!found) return null;
  const { estimate: _estimate, history, outreach, ...contact } = found;
  return {
    format: "rolodex-person",
    version: 5,
    exportedAt: now.toISOString(),
    contact,
    history,
    outreach,
    applications: applicationsFor(db, id).map(({ people, open: _open, ...a }) => ({
      ...a,
      parts: people.filter((p) => p.id === id).map((p) => p.part),
    })),
    reconnectSkip: getReconnectSkip(db, id),
    lastInTouch: getHandSetDay(db, id),
    interactions: db.all<{ kind: string; direction: string; occurredAt: string }>(
      `SELECT kind, direction, occurred_at AS occurredAt FROM interactions
         WHERE contact_id = $id ORDER BY occurred_at, id`,
      { id },
    ),
  };
}
