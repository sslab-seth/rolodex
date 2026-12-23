// The weekly reconnect list (F-213): a few people the user hasn't talked to in 90 days or more
// (or ever), each with a reason to get in touch now. Worked out on demand, never stored; the
// only state is the user's own "skip this week". The core never decides "today".
import { type ApplicationStage, isOpenStage } from "./applications";
import { ContactNotFoundError } from "./errors";
import { displayName } from "./normalize";
import { estimateStrength, signalsByContact } from "./notes";
import { addDays, cleanDay, daysBetween } from "./outreach";
import type { SqlDatabase } from "./sql";
import { targetMatches } from "./targets";

/** No interaction in this many days (or none ever) to be on the list. */
export const RECONNECT_DAYS = 90;
export const RECONNECT_DEFAULT = 7;
export const MAX_RECONNECT = 25;
/** "Skip this week" hides a person for this many days from the day they were skipped. */
export const SKIP_DAYS = 7;
/** Days, starting today, in which a connection anniversary counts. */
const ANNIVERSARY_WINDOW = 7;
/** At least this many interactions for "you used to talk often". */
const OFTEN = 3;

/** Strongest first: a person's reasons, and the list, are ordered by this. */
export const RECONNECT_REASONS = [
  "target_current",
  "target_former",
  "job_change",
  "anniversary",
  "lost_touch",
] as const;
export type ReconnectReasonKind = (typeof RECONNECT_REASONS)[number];

/** Why someone is worth getting back in touch with. Data, not sentences: each interface words them. */
export type ReconnectReason =
  /** Works now at a target company (the company as recorded for them). */
  | { kind: "target_current"; company: string }
  /** Worked at a target company before. */
  | { kind: "target_former"; company: string }
  /** Moved to this company in the last 90 days. */
  | { kind: "job_change"; company: string }
  /** Connected `years` years ago; the anniversary falls on `day`, within the next 7 days. */
  | { kind: "anniversary"; years: number; day: string }
  /** At least 3 interactions, the last one 90 or more days ago. */
  | { kind: "lost_touch" };

export interface ReconnectRow {
  id: number;
  name: string;
  profileUrl: string | null;
  company: string | null;
  title: string | null;
  /** Set by the user, or null. */
  strength: number | null;
  /** 1-4, from interactions. Used for ordering only when `strength` is null. */
  estimate: number;
  lastInteraction: string | null;
  /** Days since the last interaction, or null when there was none. */
  daysSince: number | null;
  interactions: number;
  /** Strongest first; never empty. */
  reasons: ReconnectReason[];
}

export interface ReconnectList {
  today: string;
  people: ReconnectRow[];
  /** People skipped for this week (skips still active today). */
  skipped: number;
  /** How many more people qualified beyond the limit. */
  more: number;
}

export interface ReconnectSkip {
  skippedOn: string;
  /** The first day they show again (`YYYY-MM-DD`). */
  untilDay: string;
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/**
 * The connection anniversary in the `ANNIVERSARY_WINDOW` days starting `today`, at least one
 * year on, or null. 29 February counts on 28 February in years that aren't leap years.
 */
function anniversary(
  connectedOn: string | null,
  window: string[],
): { years: number; day: string } | null {
  if (connectedOn === null || !/^\d{4}-\d\d-\d\d$/.test(connectedOn)) return null;
  const year = Number(connectedOn.slice(0, 4));
  const md = connectedOn.slice(5);
  for (const day of window) {
    const y = Number(day.slice(0, 4));
    const dayMd = day.slice(5);
    const same = dayMd === md || (md === "02-29" && dayMd === "02-28" && !isLeap(y));
    if (same && y - year >= 1) return { years: y - year, day };
  }
  return null;
}

/**
 * The reconnect list for `today`: contacts (connections and people added by hand) with no
 * interaction in the last 90 days, or none ever, who have at least one reason. Anyone with an
 * outreach record, linked to an open application, or skipped until after today is left out.
 * Ordered by the strongest reason, then strength (the user's own, else the estimate), then the
 * most days since the last contact (never contacted last), then name and id. `limit` is 7 by
 * default, at most 25. A pure read: it writes nothing, so it works under `query_only`.
 */
export function reconnectList(
  db: SqlDatabase,
  opts: { today: string; limit?: number },
): ReconnectList {
  const today = cleanDay(opts.today);
  const limit = Math.min(MAX_RECONNECT, Math.max(1, Math.floor(opts.limit ?? RECONNECT_DEFAULT)));
  const now = new Date(`${today}T12:00:00Z`);
  const recentFrom = addDays(today, -RECONNECT_DAYS);
  const window = Array.from({ length: ANNIVERSARY_WINDOW }, (_, i) => addDays(today, i));

  const ids = (sql: string, params: Record<string, string> = {}) =>
    new Set(db.all<{ id: number }>(sql, params).map((r) => r.id));
  const reaching = ids("SELECT contact_id AS id FROM outreach");
  const skippedIds = ids("SELECT contact_id AS id FROM reconnect_skips WHERE until_day > $today", {
    today,
  });
  const applying = new Set(
    db
      .all<{ id: number; stage: ApplicationStage }>(
        `SELECT DISTINCT p.contact_id AS id, a.stage FROM application_people p
           JOIN applications a ON a.id = p.application_id`,
      )
      .filter((r) => isOpenStage(r.stage))
      .map((r) => r.id),
  );
  const targets = db.all<{ norm: string }>("SELECT name_norm AS norm FROM targets");
  const signals = signalsByContact(db);
  const strengths = new Map(
    db
      .all<{ id: number; strength: number | null }>(
        "SELECT contact_id AS id, strength FROM contact_notes",
      )
      .map((r) => [r.id, r.strength]),
  );
  const jobs = new Map<number, { company: string; norm: string; on: string }[]>();
  for (const e of db.all<{ id: number; company: string; norm: string; on: string }>(
    `SELECT contact_id AS id, company, company_norm AS norm, observed_on AS "on" FROM employment
      WHERE company_norm IS NOT NULL AND company_norm <> '' AND company IS NOT NULL`,
  )) {
    const list = jobs.get(e.id);
    if (list) list.push(e);
    else jobs.set(e.id, [e]);
  }
  const isTarget = (norm: string) => targets.some((t) => targetMatches(t.norm, norm));

  const contacts = db.all<{
    id: number;
    first_name: string | null;
    last_name: string | null;
    profile_url: string | null;
    connected_on: string | null;
    company: string | null;
    company_norm: string | null;
    title: string | null;
  }>(
    `SELECT c.id, c.first_name, c.last_name, c.profile_url, c.connected_on,
            cur.company, cur.company_norm, cur.title
       FROM contacts c LEFT JOIN current_employment cur ON cur.contact_id = c.id
      WHERE c.is_connection = 1 OR c.added_at IS NOT NULL`,
  );

  const all: ReconnectRow[] = [];
  for (const c of contacts) {
    if (reaching.has(c.id) || applying.has(c.id) || skippedIds.has(c.id)) continue;
    const s = signals.get(c.id) ?? { interactions: 0, bothWays: false, last: null };
    const daysSince = s.last === null ? null : daysBetween(s.last.slice(0, 10), today);
    if (daysSince !== null && daysSince < RECONNECT_DAYS) continue;

    const reasons: ReconnectReason[] = [];
    const curNorm = c.company_norm || null;
    const history = jobs.get(c.id) ?? [];
    if (curNorm !== null && c.company !== null && isTarget(curNorm)) {
      reasons.push({ kind: "target_current", company: c.company });
    }
    // The latest earlier job at a target other than one they work at now.
    const formerTarget = (norm: string) =>
      targets.some(
        (t) => targetMatches(t.norm, norm) && (curNorm === null || !targetMatches(t.norm, curNorm)),
      );
    const former = history
      .filter((j) => j.norm !== curNorm && formerTarget(j.norm))
      .sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0))[0];
    if (former) reasons.push({ kind: "target_former", company: former.company });
    if (curNorm !== null && c.company !== null && new Set(history.map((j) => j.norm)).size >= 2) {
      const firstSeen = history
        .filter((j) => j.norm === curNorm)
        .reduce<string | null>((min, j) => (min === null || j.on < min ? j.on : min), null);
      if (firstSeen !== null && firstSeen > recentFrom && firstSeen <= today) {
        reasons.push({ kind: "job_change", company: c.company });
      }
    }
    const anniv = anniversary(c.connected_on, window);
    if (anniv) reasons.push({ kind: "anniversary", ...anniv });
    if (s.interactions >= OFTEN) reasons.push({ kind: "lost_touch" });
    if (reasons.length === 0) continue;

    all.push({
      id: c.id,
      name: displayName(c.first_name, c.last_name, c.profile_url),
      profileUrl: c.profile_url,
      company: c.company,
      title: c.title,
      strength: strengths.get(c.id) ?? null,
      estimate: estimateStrength(s, now),
      lastInteraction: s.last,
      daysSince,
      interactions: s.interactions,
      reasons,
    });
  }

  const order = (r: ReconnectRow) =>
    RECONNECT_REASONS.indexOf((r.reasons[0] as ReconnectReason).kind);
  const rank = (r: ReconnectRow) => r.strength ?? r.estimate;
  all.sort((a, b) => {
    if (order(a) !== order(b)) return order(a) - order(b);
    if (rank(a) !== rank(b)) return rank(b) - rank(a);
    if (a.daysSince !== b.daysSince) {
      if (a.daysSince === null) return 1;
      if (b.daysSince === null) return -1;
      return b.daysSince - a.daysSince;
    }
    return a.name.localeCompare(b.name) || a.id - b.id;
  });
  return {
    today,
    people: all.slice(0, limit),
    skipped: skippedIds.size,
    more: Math.max(0, all.length - limit),
  };
}

/** A person's skip as stored, or null. It may have expired (`untilDay <= today`). */
export function getReconnectSkip(db: SqlDatabase, contactId: number): ReconnectSkip | null {
  return db.get<ReconnectSkip>(
    `SELECT skipped_on AS skippedOn, until_day AS untilDay FROM reconnect_skips
      WHERE contact_id = $id`,
    { id: contactId },
  );
}

/** Write or (null) remove a person's skip as given. No transaction, for use inside one. */
export function putReconnectSkip(
  db: SqlDatabase,
  contactId: number,
  skip: ReconnectSkip | null,
): void {
  if (skip === null) {
    db.run("DELETE FROM reconnect_skips WHERE contact_id = $id", { id: contactId });
    return;
  }
  db.run(
    `INSERT INTO reconnect_skips (contact_id, skipped_on, until_day) VALUES ($id, $on, $until)
       ON CONFLICT (contact_id) DO UPDATE SET
         skipped_on = excluded.skipped_on, until_day = excluded.until_day`,
    { id: contactId, on: skip.skippedOn, until: skip.untilDay },
  );
}

/** Hide a person from the reconnect list for 7 days from `today`. Opens its own transaction. */
export function skipReconnect(db: SqlDatabase, contactId: number, today: string): ReconnectSkip {
  const day = cleanDay(today);
  const skip = { skippedOn: day, untilDay: addDays(day, SKIP_DAYS) };
  return db.transaction(() => {
    if (!db.get("SELECT 1 FROM contacts WHERE id = $id", { id: contactId })) {
      throw new ContactNotFoundError(contactId);
    }
    putReconnectSkip(db, contactId, skip);
    return skip;
  });
}

/** Undo a skip. False when there was none. One statement, so it is safe inside a transaction. */
export function unskipReconnect(db: SqlDatabase, contactId: number): boolean {
  return (
    db.run("DELETE FROM reconnect_skips WHERE contact_id = $id", { id: contactId }).changes > 0
  );
}

/** Undo every skip still active on `today`; expired rows go too. Returns how many were active. */
export function unskipAllReconnect(db: SqlDatabase, today: string): number {
  const day = cleanDay(today);
  return db.transaction(() => {
    const n = (
      db.get<{ n: number }>("SELECT COUNT(*) AS n FROM reconnect_skips WHERE until_day > $day", {
        day,
      }) as { n: number }
    ).n;
    db.run("DELETE FROM reconnect_skips");
    return n;
  });
}

/** Skips still active on `today`. */
export function activeSkipCount(db: SqlDatabase, today: string): number {
  return (
    db.get<{ n: number }>("SELECT COUNT(*) AS n FROM reconnect_skips WHERE until_day > $today", {
      today: cleanDay(today),
    }) as { n: number }
  ).n;
}
