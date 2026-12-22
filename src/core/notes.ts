// What the user knows about a contact: a strength (1-5) and a free-text note.
import { RolodexError, UsageError } from "./errors";
import type { SqlDatabase } from "./sql";

export const MAX_NOTE_CHARS = 5000;

export interface ContactNote {
  /** Set by the user, 1-5, or null. */
  strength: number | null;
  note: string | null;
  updatedAt: string;
}

/** Interaction facts behind the estimated strength. */
export interface Signals {
  interactions: number;
  bothWays: boolean;
  last: string | null;
}

/** Drop control characters (a restored file could hold terminal codes), keeping tabs and newlines. */
const printable = (s: string) =>
  s.replace(/\r\n?/g, "\n").replace(/\p{Cc}/gu, (c) => (c === "\n" || c === "\t" ? c : ""));

/** Trimmed note text, or null when blank. Too long is an error, so text is never cut silently. */
export function cleanNote(raw: string): string | null {
  const s = printable(raw).trim();
  if (s.length > MAX_NOTE_CHARS) {
    throw new UsageError(`a note can have at most ${MAX_NOTE_CHARS} characters`, "NOTE_TOO_LONG");
  }
  return s === "" ? null : s;
}

export const isStrength = (n: unknown): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 5;

/**
 * Estimated strength, 1-4: 1 with no interactions, else 2, plus 1 for contact in
 * both directions, plus 1 for contact in the last 12 months. Only the user can give a 5.
 */
export function estimateStrength(s: Signals, now: Date): number {
  if (s.interactions === 0) return 1;
  const cutoff = new Date(now);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
  const recent = s.last !== null && s.last.slice(0, 10) >= cutoff.toISOString().slice(0, 10);
  return 2 + (s.bothWays ? 1 : 0) + (recent ? 1 : 0);
}

export function getNote(db: SqlDatabase, contactId: number): ContactNote | null {
  return db.get<ContactNote>(
    "SELECT strength, note, updated_at AS updatedAt FROM contact_notes WHERE contact_id = $id",
    { id: contactId },
  );
}

/** Write a contact's note row as given. With neither a strength nor a note, the row is removed. */
export function putNote(db: SqlDatabase, contactId: number, n: ContactNote): void {
  if (n.strength === null && n.note === null) {
    db.run("DELETE FROM contact_notes WHERE contact_id = $id", { id: contactId });
    return;
  }
  db.run(
    `INSERT INTO contact_notes (contact_id, strength, note, updated_at)
       VALUES ($id, $strength, $note, $at)
       ON CONFLICT (contact_id) DO UPDATE SET
         strength = excluded.strength, note = excluded.note, updated_at = excluded.updated_at`,
    { id: contactId, strength: n.strength, note: n.note, at: n.updatedAt },
  );
}

/** Set or clear (`null`) a contact's strength, note or both. A field left out keeps its value. */
export function setNote(
  db: SqlDatabase,
  contactId: number,
  change: { strength?: number | null; note?: string | null },
  now: Date = new Date(),
): ContactNote | null {
  if (change.strength !== undefined && change.strength !== null && !isStrength(change.strength)) {
    throw new UsageError("strength must be a whole number from 1 to 5");
  }
  const text = typeof change.note === "string" ? cleanNote(change.note) : change.note;
  return db.transaction(() => {
    if (!db.get("SELECT 1 FROM contacts WHERE id = $id", { id: contactId })) {
      throw new RolodexError("no such contact", "CONTACT_NOT_FOUND");
    }
    const old = getNote(db, contactId);
    const strength = change.strength === undefined ? (old?.strength ?? null) : change.strength;
    const note = text === undefined ? (old?.note ?? null) : text;
    if (old && old.strength === strength && old.note === note) return old;
    putNote(db, contactId, { strength, note, updatedAt: now.toISOString() });
    return getNote(db, contactId);
  });
}

/** Interaction facts for every contact with any, by contact id. */
export function signalsByContact(db: SqlDatabase): Map<number, Signals> {
  const signals = new Map<number, Signals>();
  for (const r of db.all<{ id: number; n: number; dirs: number; last: string }>(
    `SELECT contact_id AS id, COUNT(*) AS n, COUNT(DISTINCT direction) AS dirs,
            MAX(occurred_at) AS last
       FROM interactions GROUP BY contact_id`,
  )) {
    signals.set(r.id, { interactions: r.n, bothWays: r.dirs > 1, last: r.last });
  }
  return signals;
}
