// Fill in one company for many people at once (F-207). The user pastes any text that
// lists people (a LinkedIn search page, a company's People tab, an email); rolodex looks
// only for the full names of people it already holds, then the user ticks and saves.
// The pasted text is read here and dropped: it is never stored, logged or echoed.
import { UsageError } from "./errors";
import { displayName, nameKey } from "./normalize";
import { estimateStrength, signalsByContact } from "./notes";
import { cleanCompany, putRole, rankRows } from "./roles";
import type { SqlDatabase } from "./sql";
import { targetMatches } from "./targets";

/** The most pasted text read at once: a long results page is well under this. */
export const MAX_PASTE_CHARS = 200_000;

/** Someone who could work at the company: a connection, or a person the user added. */
export interface CompanyCandidate {
  id: number;
  name: string;
  profileUrl: string | null;
  isConnection: boolean;
  addedByYou: boolean;
  /** Their current company and title, and whether the company is the user's own entry. */
  current: { company: string | null; title: string | null; byYou: boolean } | null;
  /** Their current company matches this one, as target matching sees it. */
  here: boolean;
  strength: number | null;
  estimate: number;
  interactions: number;
  lastInteraction: string | null;
}

/** Names found in pasted text. */
export interface NameMatches {
  /** People whose full name only they hold, in the order found. */
  ids: number[];
  /** One entry per name held by several people: their ids. */
  shared: number[][];
}

const CANDIDATES = "c.is_connection = 1 OR c.added_at IS NOT NULL";

/** Every candidate, in fill-in order (strongest first). */
export function companyCandidates(
  db: SqlDatabase,
  company: string,
  now: Date = new Date(),
): { company: string; candidates: CompanyCandidate[] } {
  const { name, norm } = cleanCompany(company);
  const rows = db.all<{
    id: number;
    first_name: string | null;
    last_name: string | null;
    profile_url: string | null;
    is_connection: number;
    added_at: string | null;
    company: string | null;
    company_norm: string | null;
    title: string | null;
    own_norm: string | null;
    strength: number | null;
  }>(
    `SELECT c.id, c.first_name, c.last_name, c.profile_url, c.is_connection, c.added_at,
            cur.company, cur.company_norm, cur.title, r.company_norm AS own_norm, n.strength
       FROM contacts c
       LEFT JOIN current_employment cur ON cur.contact_id = c.id
       LEFT JOIN contact_roles r ON r.contact_id = c.id
       LEFT JOIN contact_notes n ON n.contact_id = c.id
       WHERE ${CANDIDATES}`,
  );
  const signals = signalsByContact(db);
  const candidates = rows.map((r): CompanyCandidate => {
    const s = signals.get(r.id) ?? { interactions: 0, bothWays: false, last: null };
    const known = r.company !== null || r.title !== null;
    return {
      id: r.id,
      name: displayName(r.first_name, r.last_name, r.profile_url),
      profileUrl: r.profile_url,
      isConnection: r.is_connection === 1,
      addedByYou: r.added_at !== null,
      current: known ? { company: r.company, title: r.title, byYou: Boolean(r.own_norm) } : null,
      here: Boolean(r.company_norm) && targetMatches(norm, r.company_norm as string),
      strength: r.strength,
      estimate: estimateStrength(s, now),
      interactions: s.interactions,
      lastInteraction: s.last,
    };
  });
  return { company: name, candidates: rankRows(candidates) };
}

/** Where a piece of text ends and another begins: a name never spans these. */
const BREAKS = /[\r\n•|·,()[\]–—]/;
const WORD = /[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}'.-]*/gu;
/** Names have at least two words, or every first name would match. */
const MIN_WORDS = 2;
const MAX_WORDS = 6;

/** Text as words for matching: NFC, lowercase in any script, one apostrophe. */
function words(text: string): string[] {
  const folded = text.normalize("NFC").toLocaleLowerCase("und").replace(/[’‘ʼ]/g, "'");
  return (folded.match(WORD) ?? []).map((w) => w.replace(/'s$/, "").replace(/[.'-]+$/, ""));
}

/**
 * Full names of candidates found anywhere in `text`, by exact name (no fuzzy matching).
 * Throws `PASTE_TOO_LARGE` past `MAX_PASTE_CHARS`; no error ever quotes the text.
 */
export function findNamesInText(db: SqlDatabase, text: string): NameMatches {
  if (typeof text !== "string") throw new UsageError("pasted text is missing");
  if (text.length > MAX_PASTE_CHARS) {
    throw new UsageError("pasted text is too long", "PASTE_TOO_LARGE");
  }
  const byName = new Map<string, number[]>();
  for (const c of db.all<{ id: number; first_name: string | null; last_name: string | null }>(
    `SELECT c.id, c.first_name, c.last_name FROM contacts c WHERE ${CANDIDATES} ORDER BY c.id`,
  )) {
    const key = words(nameKey(c.first_name, c.last_name)).filter((w) => w !== "");
    if (key.length < MIN_WORDS || key.length > MAX_WORDS) continue;
    const k = key.join(" ");
    const ids = byName.get(k);
    if (ids) ids.push(c.id);
    else byName.set(k, [c.id]);
  }
  const ids: number[] = [];
  const shared: number[][] = [];
  const seen = new Set<string>();
  if (byName.size === 0) return { ids, shared };
  for (const piece of text.split(BREAKS)) {
    const w = words(piece).filter((x) => x !== "");
    for (let i = 0; i < w.length; i++) {
      for (let n = MIN_WORDS; n <= MAX_WORDS && i + n <= w.length; n++) {
        const k = w.slice(i, i + n).join(" ");
        const found = byName.get(k);
        if (!found || seen.has(k)) continue;
        seen.add(k);
        if (found.length === 1) ids.push(found[0] as number);
        else shared.push([...found]);
      }
    }
  }
  return { ids, shared };
}

/**
 * Set `company` as the company of each of `ids`, in one transaction. A title the user
 * entered is kept. Ids that aren't candidates, and people whose own entry already puts
 * them at this company, are skipped. `saved` counts the people changed.
 */
export function setCompanyFor(
  db: SqlDatabase,
  company: string,
  ids: number[],
  now: Date = new Date(),
): { company: string; saved: number } {
  const { name, norm } = cleanCompany(company);
  if (!Array.isArray(ids)) throw new UsageError("contact ids are missing");
  const unique = [...new Set(ids.filter((id) => Number.isSafeInteger(id)))];
  const updatedAt = now.toISOString();
  return db.transaction(() => {
    let saved = 0;
    for (const id of unique) {
      const c = db.get<{ title: string | null; own_norm: string | null }>(
        `SELECT r.title, r.company_norm AS own_norm
           FROM contacts c LEFT JOIN contact_roles r ON r.contact_id = c.id
           WHERE c.id = $id AND (${CANDIDATES})`,
        { id },
      );
      if (!c) continue;
      if (c.own_norm && targetMatches(norm, c.own_norm)) continue;
      putRole(db, id, { company: name, title: c.title, updatedAt });
      saved++;
    }
    return { company: name, saved };
  });
}
