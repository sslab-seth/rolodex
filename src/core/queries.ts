import { UsageError } from "./errors";
import {
  companyTokens,
  displayName,
  nameKey,
  normalizeCompany,
  normalizeProfileUrl,
} from "./normalize";
import { estimateStrength, getNote } from "./notes";
import { getOutreach, type Outreach } from "./outreach";
import { type ContactRole, getRole } from "./roles";
import type { SqlDatabase } from "./sql";

const DAY_MS = 86_400_000;

export interface WhoAtRow {
  id: number;
  name: string;
  profileUrl: string | null;
  title: string | null;
  company: string | null;
  status: "current" | "former";
  lastInteraction: string | null;
}

export interface LostTouchRow {
  id: number;
  name: string;
  profileUrl: string | null;
  company: string | null;
  title: string | null;
  interactions: number;
  lastInteraction: string;
  daysSince: number;
  score: number;
}

export interface WhereRow {
  company: string;
  count: number;
  topTitles: string[];
}

export interface WhereResult {
  companies: WhereRow[];
  /** Connections with no known current company (not listed). */
  unknown: number;
}

export interface EmploymentEntry {
  company: string | null;
  title: string | null;
  observedOn: string;
  /** Entered by the user, not from an export. */
  byYou: boolean;
}

export interface ContactDetail {
  id: number;
  name: string;
  /** The parts of the name as stored, for editing. */
  firstName: string | null;
  lastName: string | null;
  profileUrl: string | null;
  email: string | null;
  connectedOn: string | null;
  isConnection: boolean;
  current: { company: string | null; title: string | null } | null;
  history: EmploymentEntry[];
  interactions: {
    total: number;
    byKind: Record<string, number>;
    first: string | null;
    last: string | null;
  };
  /** Set by the user, 1-5, or null. */
  strength: number | null;
  /** 1-4, from interactions. Shown when `strength` is null. */
  estimate: number;
  note: string | null;
  /** The company and title the user entered, or null. */
  role: ContactRole | null;
  /** Added by the user, not from an export. */
  addedByYou: boolean;
  addedAt: string | null;
  /** How the user knows them (hand-added people only). */
  howKnown: string | null;
  /** The user fixed the name; no import changes it. */
  nameByYou: boolean;
  /** Stages and dates of asking them for help, or null. */
  outreach: Outreach | null;
}

export interface ContactMatch {
  id: number;
  name: string;
  profileUrl: string | null;
  company: string | null;
  title: string | null;
}

export interface ImportSummary {
  id: number;
  exportDate: string;
  kind: string;
  sourceName: string;
  importedAt: string;
  counts: Record<string, number>;
}

export interface Stats {
  contacts: number;
  connections: number;
  withCurrentCompany: number;
  /** Connections with a company from an imported export (part of `withCurrentCompany`). */
  companiesFromExports: number;
  /** Contacts with a company the user entered (part of `withCurrentCompany`). */
  companiesByYou: number;
  /** People the user added by hand. */
  addedByYou: number;
  /** Deletions rolodex remembers, so imports skip those people. */
  deletedPeople: number;
  selfUrlSet: boolean;
  imports: ImportSummary[];
}

/** True when no imported export lists any company: LinkedIn's format since December 20, 2026. */
export const isThin = (s: Stats): boolean => s.connections > 0 && s.companiesFromExports === 0;

/** Levenshtein distance with an early exit once every cell in a row exceeds `max`. */
export function levenshtein(a: string, b: string, max = Number.POSITIVE_INFINITY): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(
        (prev[j] as number) + 1,
        (cur[j - 1] as number) + 1,
        (prev[j - 1] as number) + cost,
      );
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length] as number;
}

/** True if a normalized company name matches the normalized query. */
export function companyMatches(query: string, candidate: string): boolean {
  if (candidate === query) return true;
  const qt = companyTokens(query);
  const ct = new Set(companyTokens(candidate));
  if (qt.length > 0 && qt.every((t) => ct.has(t))) return true;
  return query.length >= 5 && levenshtein(query, candidate, 2) <= 2;
}

/** Every distinct normalized company name on record. */
export function companyNorms(db: SqlDatabase): string[] {
  return db
    .all<{ n: string }>(
      "SELECT DISTINCT company_norm AS n FROM employment WHERE company_norm IS NOT NULL",
    )
    .map((r) => r.n);
}

/**
 * Who do I know at a company? Current employees first, former ones flagged.
 * `exact` matches only the same normalized name (a company picked from a list),
 * not similar ones.
 */
export function whoAt(
  db: SqlDatabase,
  company: string,
  opts: { includeFormer?: boolean; exact?: boolean } = {},
): WhoAtRow[] {
  const query = normalizeCompany(company);
  if (query === "") throw new UsageError("company name is empty");
  const includeFormer = opts.includeFormer ?? true;

  const norms = companyNorms(db).filter((n) =>
    opts.exact ? n === query : companyMatches(query, n),
  );
  return peopleAt(db, norms, includeFormer);
}

/** People with a job at any of these normalized company names, sorted as `whoAt` does. */
export function peopleAt(db: SqlDatabase, norms: string[], includeFormer = true): WhoAtRow[] {
  if (norms.length === 0) return [];
  const matched = new Set(norms);

  const rows = db.all<{
    id: number;
    first_name: string | null;
    last_name: string | null;
    profile_url: string | null;
    company: string | null;
    company_norm: string;
    title: string | null;
    cur_norm: string | null;
    cur_title: string | null;
    last_interaction: string | null;
  }>(
    `SELECT c.id, c.first_name, c.last_name, c.profile_url,
              o.company, o.company_norm, o.title, o.observed_on, o.import_id,
              cur.company_norm AS cur_norm, cur.title AS cur_title,
              (SELECT MAX(occurred_at) FROM interactions i WHERE i.contact_id = c.id) AS last_interaction
       FROM employment o
       JOIN contacts c ON c.id = o.contact_id
       LEFT JOIN current_employment cur ON cur.contact_id = c.id
       WHERE o.company_norm IN (SELECT value FROM json_each($norms))
       ORDER BY o.manual DESC, o.observed_on DESC, o.import_id DESC, o.id DESC`,
    { norms: JSON.stringify(norms) },
  );

  const byContact = new Map<number, WhoAtRow & { lastName: string }>();
  for (const r of rows) {
    if (byContact.has(r.id)) continue; // rows are newest first: keep the latest matching observation
    const isCurrent = r.cur_norm !== null && matched.has(r.cur_norm);
    if (!isCurrent && !includeFormer) continue;
    byContact.set(r.id, {
      id: r.id,
      name: displayName(r.first_name, r.last_name, r.profile_url),
      profileUrl: r.profile_url,
      // A title-only role keeps the imported company, so show the title you entered.
      title: isCurrent ? r.cur_title : r.title,
      company: r.company,
      status: isCurrent ? "current" : "former",
      lastInteraction: r.last_interaction,
      lastName: (r.last_name ?? "").toLowerCase(),
    });
  }

  return [...byContact.values()]
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === "current" ? -1 : 1;
      const la = a.lastInteraction ?? "";
      const lb = b.lastInteraction ?? "";
      if (la !== lb) return la < lb ? 1 : -1;
      return a.lastName.localeCompare(b.lastName);
    })
    .map(({ lastName: _ignored, ...row }) => row);
}

/** Contacts you once interacted with but haven't for at least `minDays`, ranked by score. */
export function lostTouch(
  db: SqlDatabase,
  opts: { now?: Date; minDays?: number; limit?: number } = {},
): LostTouchRow[] {
  const now = (opts.now ?? new Date()).getTime();
  const minDays = opts.minDays ?? 180;
  const limit = opts.limit ?? 25;

  const rows = db.all<{
    id: number;
    first_name: string | null;
    last_name: string | null;
    profile_url: string | null;
    company: string | null;
    title: string | null;
    n: number;
    last: string;
  }>(
    `SELECT c.id, c.first_name, c.last_name, c.profile_url, cur.company, cur.title,
              COUNT(i.id) AS n, MAX(i.occurred_at) AS last
       FROM contacts c
       JOIN interactions i ON i.contact_id = c.id
       LEFT JOIN current_employment cur ON cur.contact_id = c.id
       GROUP BY c.id`,
  );

  const out: LostTouchRow[] = [];
  for (const r of rows) {
    // Stored dates are our own ISO strings (date-only or ...Z), both parsed as UTC.
    const lastMs = Date.parse(r.last.length === 10 ? `${r.last}T00:00:00Z` : r.last);
    if (Number.isNaN(lastMs)) continue;
    const daysSince = Math.floor((now - lastMs) / DAY_MS);
    if (daysSince < minDays) continue;
    out.push({
      id: r.id,
      name: displayName(r.first_name, r.last_name, r.profile_url),
      profileUrl: r.profile_url,
      company: r.company,
      title: r.title,
      interactions: r.n,
      lastInteraction: r.last,
      daysSince,
      score: Math.round(Math.log2(1 + r.n) * daysSince * 100) / 100,
    });
  }
  out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return out.slice(0, limit);
}

/** Where do my connections work? Grouped by current company. */
export function where(db: SqlDatabase, opts: { limit?: number } = {}): WhereResult {
  const limit = opts.limit ?? 25;
  const rows = db.all<{
    company: string | null;
    company_norm: string | null;
    title: string | null;
  }>(
    `SELECT cur.company, cur.company_norm, cur.title
       FROM contacts c
       LEFT JOIN current_employment cur ON cur.contact_id = c.id
       WHERE c.is_connection = 1`,
  );

  let unknown = 0;
  const groups = new Map<
    string,
    { count: number; spellings: Map<string, number>; titles: Map<string, number> }
  >();
  for (const r of rows) {
    if (!r.company_norm || !r.company) {
      unknown++;
      continue;
    }
    let g = groups.get(r.company_norm);
    if (!g) {
      g = { count: 0, spellings: new Map(), titles: new Map() };
      groups.set(r.company_norm, g);
    }
    g.count++;
    g.spellings.set(r.company, (g.spellings.get(r.company) ?? 0) + 1);
    if (r.title) g.titles.set(r.title, (g.titles.get(r.title) ?? 0) + 1);
  }

  const top = (m: Map<string, number>, n: number) =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, n)
      .map(([k]) => k);

  const companies = [...groups.values()]
    .map((g) => ({
      company: top(g.spellings, 1)[0] as string,
      count: g.count,
      topTitles: top(g.titles, 3),
    }))
    .sort((a, b) => b.count - a.count || a.company.localeCompare(b.company))
    .slice(0, limit);
  return { companies, unknown };
}

const SQL_CURRENT = "SELECT company, title FROM current_employment WHERE contact_id = $id";

type ContactRow = {
  id: number;
  first_name: string | null;
  last_name: string | null;
  profile_url: string | null;
  email: string | null;
  connected_on: string | null;
  is_connection: number;
  added_at: string | null;
  how_known: string | null;
  name_by_you_at: string | null;
};

/**
 * Ids of contacts with this text in their full name, by last name then first. Matched in
 * JavaScript: SQLite's lower() folds only A-Z, so it would miss "Ñandú" for "ñandú".
 */
function idsByName(db: SqlDatabase, query: string): number[] {
  const q = nameKey(query, null);
  if (q === "") return [];
  return db
    .all<{ id: number; first_name: string | null; last_name: string | null }>(
      "SELECT id, first_name, last_name FROM contacts",
    )
    .filter((c) => nameKey(c.first_name, c.last_name).includes(q))
    .sort(
      (a, b) =>
        (a.last_name ?? "").localeCompare(b.last_name ?? "") ||
        (a.first_name ?? "").localeCompare(b.first_name ?? "") ||
        a.id - b.id,
    )
    .map((c) => c.id);
}

/** How many contacts have this text in their name. `show` lists at most 20 of them. */
export function countByName(db: SqlDatabase, query: string): number {
  return idsByName(db, query).length;
}

/** Look up a contact by profile URL or name substring. One match gives detail; several give a list. */
export function show(
  db: SqlDatabase,
  query: string,
  opts: { now?: Date } = {},
): ContactDetail | ContactMatch[] {
  const q = query.trim();
  if (q === "") throw new UsageError("show needs a name or profile URL");
  const url = normalizeProfileUrl(q);
  let found: ContactRow[];
  if (url) {
    // Until merged, a hand-added person and an export contact can share a link.
    found = db.all<ContactRow>(
      "SELECT * FROM contacts WHERE profile_key = $k OR profile_url = $k ORDER BY id",
      { k: url },
    );
  } else {
    found = idsByName(db, q)
      .slice(0, 21)
      .map(
        (id) => db.get<ContactRow>("SELECT * FROM contacts WHERE id = $id", { id }) as ContactRow,
      );
  }

  if (found.length !== 1) {
    return found.slice(0, 20).map((c) => {
      const e = db.get<{ company: string | null; title: string | null }>(SQL_CURRENT, { id: c.id });
      return {
        id: c.id,
        name: displayName(c.first_name, c.last_name, c.profile_url),
        profileUrl: c.profile_url,
        company: e?.company ?? null,
        title: e?.title ?? null,
      };
    });
  }

  return detail(db, found[0] as ContactRow, opts.now);
}

/** One contact by its database id, or null. For links: names repeat and profile URLs can be missing. */
export function showById(
  db: SqlDatabase,
  id: number,
  opts: { now?: Date } = {},
): ContactDetail | null {
  const c = db.get<ContactRow>("SELECT * FROM contacts WHERE id = $id", { id });
  return c ? detail(db, c, opts.now) : null;
}

function detail(db: SqlDatabase, c: ContactRow, now: Date = new Date()): ContactDetail {
  const history = db
    .all<{ company: string | null; title: string | null; observed_on: string; manual: number }>(
      `SELECT company, title, observed_on, manual FROM employment
         WHERE contact_id = $id ORDER BY manual DESC, observed_on DESC, import_id DESC, id DESC`,
      { id: c.id },
    )
    .map((h) => ({
      company: h.company,
      title: h.title,
      observedOn: h.observed_on,
      byYou: h.manual === 1,
    }));
  const current = db.get<{ company: string | null; title: string | null }>(SQL_CURRENT, {
    id: c.id,
  });
  const kinds = db.all<{ kind: string; n: number; first: string; last: string }>(
    `SELECT kind, COUNT(*) AS n, MIN(occurred_at) AS first, MAX(occurred_at) AS last
       FROM interactions WHERE contact_id = $id GROUP BY kind`,
    { id: c.id },
  );
  const directions = db.all("SELECT DISTINCT direction FROM interactions WHERE contact_id = $id", {
    id: c.id,
  }).length;
  const own = getNote(db, c.id);

  const byKind: Record<string, number> = {};
  let total = 0;
  let first: string | null = null;
  let last: string | null = null;
  for (const k of kinds) {
    byKind[k.kind] = k.n;
    total += k.n;
    if (first === null || k.first < first) first = k.first;
    if (last === null || k.last > last) last = k.last;
  }

  return {
    id: c.id,
    name: displayName(c.first_name, c.last_name, c.profile_url),
    firstName: c.first_name,
    lastName: c.last_name,
    profileUrl: c.profile_url,
    email: c.email,
    connectedOn: c.connected_on,
    isConnection: c.is_connection === 1,
    current: current ? { company: current.company, title: current.title } : null,
    history,
    interactions: { total, byKind, first, last },
    strength: own?.strength ?? null,
    estimate: estimateStrength({ interactions: total, bothWays: directions > 1, last }, now),
    note: own?.note ?? null,
    role: getRole(db, c.id),
    addedByYou: c.added_at !== null,
    addedAt: c.added_at,
    howKnown: c.how_known,
    nameByYou: c.name_by_you_at !== null,
    outreach: getOutreach(db, c.id),
  };
}

/** Database totals and import history, newest first. */
export function stats(db: SqlDatabase): Stats {
  const n = (sql: string) => (db.get<{ n: number }>(sql) as { n: number }).n;
  const imports = db
    .all<{
      id: number;
      export_date: string;
      kind: string;
      source_name: string;
      imported_at: string;
      counts: string;
    }>(
      `SELECT id, export_date, kind, source_name, imported_at, counts FROM imports
         ORDER BY export_date DESC, id DESC`,
    )
    .map((r) => ({
      id: r.id,
      exportDate: r.export_date,
      kind: r.kind,
      sourceName: r.source_name,
      importedAt: r.imported_at,
      counts: JSON.parse(r.counts) as Record<string, number>,
    }));
  return {
    contacts: n("SELECT COUNT(*) AS n FROM contacts"),
    connections: n("SELECT COUNT(*) AS n FROM contacts WHERE is_connection = 1"),
    withCurrentCompany: n(
      "SELECT COUNT(*) AS n FROM current_employment WHERE company_norm IS NOT NULL AND company_norm <> ''",
    ),
    companiesFromExports: n(
      `SELECT COUNT(DISTINCT contact_id) AS n FROM employment_observations
         WHERE company_norm IS NOT NULL AND company_norm <> ''`,
    ),
    companiesByYou: n(
      "SELECT COUNT(*) AS n FROM contact_roles WHERE company_norm IS NOT NULL AND company_norm <> ''",
    ),
    addedByYou: n("SELECT COUNT(*) AS n FROM contacts WHERE added_at IS NOT NULL"),
    deletedPeople: n("SELECT COUNT(*) AS n FROM deleted_people"),
    selfUrlSet: db.get("SELECT 1 FROM meta WHERE key = 'self_url'") !== null,
    imports,
  };
}
