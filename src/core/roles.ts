// The company and title the user enters for a contact. Since December 20, 2026,
// LinkedIn exports no longer list them, so this is how who-at and targets work again.
import { RolodexError, UsageError } from "./errors";
import { displayName, normalizeCompany } from "./normalize";
import { estimateStrength, signalsByContact } from "./notes";
import type { SqlDatabase } from "./sql";

export const MAX_ROLE_CHARS = 200;
export const MAX_FILL_IN = 150;

export interface ContactRole {
  company: string | null;
  title: string | null;
  updatedAt: string;
}

/** A connection with no known company, to fill in. */
export interface FillInRow {
  id: number;
  name: string;
  profileUrl: string | null;
  connectedOn: string | null;
  /** The hand-entered title, if there is one. */
  title: string | null;
  /** Set by the user, 1-5, or null. */
  strength: number | null;
  /** 1-4, from interactions. Used for ranking only when `strength` is null. */
  estimate: number;
  interactions: number;
  lastInteraction: string | null;
}

export interface FillInList {
  /** Connections with no current company. */
  total: number;
  /** Contacts with a hand-entered company. */
  filled: number;
  people: FillInRow[];
}

/** Text on one line: runs of whitespace become one space, control characters go. */
export const oneLine = (raw: string) =>
  raw
    .replace(/\s+/g, " ")
    .replace(/\p{Cc}/gu, "")
    .trim();

/** A company's display name and matching key. Throws when there is no name in it. */
export function cleanCompany(raw: string): { name: string; norm: string } {
  const name = oneLine(raw);
  const norm = normalizeCompany(name);
  if (norm === "") throw new UsageError("company name is empty");
  if (name.length > MAX_ROLE_CHARS) throw new UsageError("company name is too long");
  return { name, norm };
}

/** A job title on one line, or null when blank. Too long is an error, never cut silently. */
export function cleanTitle(raw: string): string | null {
  const s = oneLine(raw);
  if (s.length > MAX_ROLE_CHARS) throw new UsageError("job title is too long");
  return s === "" ? null : s;
}

export function getRole(db: SqlDatabase, contactId: number): ContactRole | null {
  return db.get<ContactRole>(
    "SELECT company, title, updated_at AS updatedAt FROM contact_roles WHERE contact_id = $id",
    { id: contactId },
  );
}

/** Write a contact's role as given (`company` already clean). Null, or neither field, removes it. */
export function putRole(db: SqlDatabase, contactId: number, role: ContactRole | null): void {
  if (role === null || (role.company === null && role.title === null)) {
    db.run("DELETE FROM contact_roles WHERE contact_id = $id", { id: contactId });
    return;
  }
  db.run(
    `INSERT INTO contact_roles (contact_id, company, company_norm, title, updated_at)
       VALUES ($id, $company, $norm, $title, $at)
       ON CONFLICT (contact_id) DO UPDATE SET
         company = excluded.company, company_norm = excluded.company_norm,
         title = excluded.title, updated_at = excluded.updated_at`,
    {
      id: contactId,
      company: role.company,
      norm: role.company === null ? null : normalizeCompany(role.company),
      title: role.title,
      at: role.updatedAt,
    },
  );
}

/**
 * Set or clear (`null`, or a blank company) a contact's company, title or both.
 * A field left out keeps its value. With neither left, the role is removed.
 */
export function setRole(
  db: SqlDatabase,
  contactId: number,
  change: { company?: string | null; title?: string | null },
  now: Date = new Date(),
): ContactRole | null {
  const company =
    typeof change.company === "string"
      ? oneLine(change.company) === ""
        ? null
        : cleanCompany(change.company).name
      : change.company;
  const title = typeof change.title === "string" ? cleanTitle(change.title) : change.title;
  return db.transaction(() => {
    if (!db.get("SELECT 1 FROM contacts WHERE id = $id", { id: contactId })) {
      throw new RolodexError("no such contact", "CONTACT_NOT_FOUND");
    }
    const old = getRole(db, contactId);
    const next = {
      company: company === undefined ? (old?.company ?? null) : company,
      title: title === undefined ? (old?.title ?? null) : title,
    };
    if (old && old.company === next.company && old.title === next.title) return old;
    putRole(db, contactId, { ...next, updatedAt: now.toISOString() });
    return getRole(db, contactId);
  });
}

/** What fill-in order ranks by. */
export interface RankedRow {
  id: number;
  name: string;
  strength: number | null;
  estimate: number;
  lastInteraction: string | null;
  interactions: number;
}

/**
 * Sort in place, the people worth filling in first at the top: strongest (the user's own
 * strength, else the estimate), then most recent contact, then most contact, then name.
 */
export function rankRows<T extends RankedRow>(rows: T[]): T[] {
  const rank = (p: T) => p.strength ?? p.estimate;
  return rows.sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(b) - rank(a);
    const la = a.lastInteraction ?? "";
    const lb = b.lastInteraction ?? "";
    if (la !== lb) return la < lb ? 1 : -1;
    if (a.interactions !== b.interactions) return b.interactions - a.interactions;
    return a.name.localeCompare(b.name) || a.id - b.id;
  });
}

/**
 * Connections with no current company, the people worth filling in first at the top:
 * strongest (the user's own strength, else the estimate), then most recent contact,
 * then most contact, then name. `limit` is 50 by default, at most 150.
 */
export function fillInList(db: SqlDatabase, opts: { limit?: number; now?: Date } = {}): FillInList {
  const now = opts.now ?? new Date();
  const limit = Math.min(MAX_FILL_IN, Math.max(1, Math.floor(opts.limit ?? 50)));
  const rows = db.all<{
    id: number;
    first_name: string | null;
    last_name: string | null;
    profile_url: string | null;
    connected_on: string | null;
    title: string | null;
    strength: number | null;
  }>(
    `SELECT c.id, c.first_name, c.last_name, c.profile_url, c.connected_on,
            r.title, n.strength
       FROM contacts c
       LEFT JOIN current_employment cur ON cur.contact_id = c.id
       LEFT JOIN contact_roles r ON r.contact_id = c.id
       LEFT JOIN contact_notes n ON n.contact_id = c.id
       WHERE c.is_connection = 1 AND (cur.company_norm IS NULL OR cur.company_norm = '')`,
  );
  const signals = signalsByContact(db);
  const people = rows.map((r): FillInRow => {
    const s = signals.get(r.id) ?? { interactions: 0, bothWays: false, last: null };
    return {
      id: r.id,
      name: displayName(r.first_name, r.last_name, r.profile_url),
      profileUrl: r.profile_url,
      connectedOn: r.connected_on,
      title: r.title,
      strength: r.strength,
      estimate: estimateStrength(s, now),
      interactions: s.interactions,
      lastInteraction: s.last,
    };
  });
  rankRows(people);
  const filled = (
    db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM contact_roles WHERE company_norm IS NOT NULL AND company_norm <> ''",
    ) as { n: number }
  ).n;
  return { total: people.length, filled, people: people.slice(0, limit) };
}
