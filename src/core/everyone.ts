// Everyone (F-235): every person by name, one list for the web app, the command line and Claude,
// and the CSV export of it. Sorted by name; filtered by name or current company.
import { toCsv } from "./csv";
import { displayName, nameKey } from "./normalize";
import type { SqlDatabase } from "./sql";
import { lastInTouchById } from "./touch";

export const EVERYONE_LIMIT = 100;
export const MAX_EVERYONE = 200;

export interface EveryoneRow {
  id: number;
  name: string;
  company: string | null;
  title: string | null;
  /** In a LinkedIn export's connections. */
  isConnection: boolean;
  /** `YYYY-MM-DD` the user added them by hand, or null for people from an export. */
  addedByYou: string | null;
  /** `YYYY-MM-DD`, or null when unknown (`lastInTouch`, F-231). */
  lastInTouch: string | null;
}

export interface Everyone {
  people: EveryoneRow[];
  /** Everyone matching the filter, before paging. */
  total: number;
  offset: number;
  limit: number;
}

type Row = {
  id: number;
  first_name: string | null;
  last_name: string | null;
  profile_url: string | null;
  email: string | null;
  connected_on: string | null;
  is_connection: number;
  added: string | null;
  company: string | null;
  title: string | null;
  strength: number | null;
};

const SQL_ALL = `SELECT c.id, c.first_name, c.last_name, c.profile_url, c.email, c.connected_on,
       c.is_connection, substr(c.added_at, 1, 10) AS added, cur.company, cur.title, n.strength
  FROM contacts c
  LEFT JOIN current_employment cur ON cur.contact_id = c.id
  LEFT JOIN contact_notes n ON n.contact_id = c.id`;

const collator = new Intl.Collator("und");
/** Case folded for any script, accents kept: "Zoe" and "Zoë" differ. */
const fold = (s: string) => s.normalize("NFC").toLocaleLowerCase("und");

/** Every row with its display name, sorted by the name's `nameKey`, then id. */
function sorted(db: SqlDatabase): (Row & { name: string; key: string })[] {
  return db
    .all<Row>(SQL_ALL)
    .map((r) => {
      const name = displayName(r.first_name, r.last_name, r.profile_url);
      return { ...r, name, key: nameKey(name, null) };
    })
    .sort((a, b) => collator.compare(a.key, b.key) || a.id - b.id);
}

/**
 * Everyone, a page at a time. `filter` matches the name (as `show` does) or the current company,
 * case folded with accents kept. `limit` is 1 to 200 (default 100); `offset` past the end gives an
 * empty page and the total.
 */
export function everyone(
  db: SqlDatabase,
  opts: { offset?: number; limit?: number; filter?: string } = {},
): Everyone {
  const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? EVERYONE_LIMIT)), MAX_EVERYONE);
  const offset = Math.max(0, Math.floor(opts.offset ?? 0));
  const q = nameKey(opts.filter ?? "", null);
  const all = sorted(db);
  const matched =
    q === ""
      ? all
      : all.filter(
          (r) =>
            nameKey(r.first_name, r.last_name).includes(q) ||
            r.key.includes(q) ||
            (r.company !== null && fold(r.company).includes(q)),
        );
  const page = matched.slice(offset, offset + limit);
  const days = page.length > 0 ? lastInTouchById(db) : new Map();
  return {
    people: page.map((r) => ({
      id: r.id,
      name: r.name,
      company: r.company,
      title: r.title,
      isConnection: r.is_connection === 1,
      addedByYou: r.added,
      lastInTouch: days.get(r.id)?.day ?? null,
    })),
    total: matched.length,
    offset,
    limit,
  };
}

/** A stored profile link (`linkedin.com/in/...`) as a full address a spreadsheet can open. */
const profileLink = (url: string | null): string | null =>
  url?.startsWith("linkedin.com/in/") ? `https://${url}` : url;

export const EVERYONE_CSV_HEADER = [
  "First name",
  "Last name",
  "Company",
  "Title",
  "Connection",
  "Added by you",
  "Connected on",
  "Last in touch",
  "Strength",
  "LinkedIn profile",
  "Email",
];

/**
 * Everyone as a CSV file the user keeps (F-235): sorted as `everyone`, whatever the filter. It
 * holds email addresses where rolodex has them, and no notes (the notes file backs those up).
 */
export function everyoneCsv(db: SqlDatabase): { text: string; count: number } {
  const all = sorted(db);
  const days = lastInTouchById(db);
  const rows = all.map((r) => [
    r.first_name,
    r.last_name,
    r.company,
    r.title,
    r.is_connection === 1 ? "yes" : "no",
    r.added,
    r.connected_on,
    days.get(r.id)?.day ?? null,
    r.strength,
    profileLink(r.profile_url),
    r.email,
  ]);
  return { text: toCsv(EVERYONE_CSV_HEADER, rows), count: rows.length };
}
