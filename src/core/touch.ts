// Time apart (F-231): when the user was last in touch with someone, and who they have drifted
// apart from. The last-in-touch day is the later of the newest interaction from an export and a
// day the user set by hand. Days are `YYYY-MM-DD`; the core never decides "today".
import { ContactNotFoundError, UsageError } from "./errors";
import { displayName } from "./normalize";
import { cleanDay, daysBetween } from "./outreach";
import type { SqlDatabase } from "./sql";

/**
 * The time-apart buckets, in days. 0 means "under 30 days" (0 to 29, F-232) and is the only
 * bucket that isn't cumulative. The rest are: "90+" includes everyone at 180+ and 365+.
 */
export const TIME_APART_BUCKETS = [0, 30, 90, 180, 365] as const;
/** The top of the "under 30 days" bucket (bucket 0), exclusive. */
export const RECENT_DAYS = 30;
export type TimeApartBucket = (typeof TIME_APART_BUCKETS)[number];
export const MAX_TIME_APART = 500;

export const isTimeApartBucket = (n: unknown): n is TimeApartBucket =>
  TIME_APART_BUCKETS.includes(n as TimeApartBucket);

export interface LastInTouch {
  /** `YYYY-MM-DD` */
  day: string;
  /** "you" when the hand-set day is the later one (or the same), else "export". */
  source: "export" | "you";
}

/** The day the user set by hand, as stored. */
export interface HandSetDay {
  day: string;
  updatedAt: string;
}

export interface TimeApartRow {
  id: number;
  name: string;
  profileUrl: string | null;
  company: string | null;
  title: string | null;
  day: string;
  source: "export" | "you";
  /** Whole days from `day` to today. */
  days: number;
}

export interface TimeApart {
  today: string;
  /** The bucket listed, or null when none was asked for. */
  minDays: TimeApartBucket | null;
  /** In the bucket picked (under 30 days for 0, else at or over `minDays`), the most recent drift first; empty when `minDays` is null. */
  people: TimeApartRow[];
  /** How many people the list had before the limit. */
  total: number;
  /** People in each bucket, in `TIME_APART_BUCKETS` order (0: under 30 days; else at or over). */
  counts: { minDays: TimeApartBucket; count: number }[];
  /** People with any known day: with none, no bucket can fill. */
  known: number;
}

/** Whether someone `days` apart is in a bucket: under 30 for 0, else at or over it. */
const inBucket = (days: number, bucket: number): boolean =>
  bucket === 0 ? days < RECENT_DAYS : days >= bucket;

/** The later of two days, the hand-set one winning a tie. */
function later(exported: string | null, mine: string | null): LastInTouch | null {
  if (mine !== null && (exported === null || mine >= exported)) return { day: mine, source: "you" };
  return exported === null ? null : { day: exported, source: "export" };
}

export function getHandSetDay(db: SqlDatabase, contactId: number): HandSetDay | null {
  return db.get<HandSetDay>(
    "SELECT day, updated_at AS updatedAt FROM last_in_touch WHERE contact_id = $id",
    { id: contactId },
  );
}

/** Write or (null) remove the hand-set day, as given. Safe inside a transaction. */
export function putLastInTouch(db: SqlDatabase, contactId: number, d: HandSetDay | null): void {
  if (d === null) {
    db.run("DELETE FROM last_in_touch WHERE contact_id = $id", { id: contactId });
    return;
  }
  db.run(
    `INSERT INTO last_in_touch (contact_id, day, updated_at) VALUES ($id, $day, $at)
       ON CONFLICT (contact_id) DO UPDATE SET day = excluded.day, updated_at = excluded.updated_at`,
    { id: contactId, day: d.day, at: d.updatedAt },
  );
}

/**
 * Set (or with null, clear) the day the user was last in touch with someone. A day after `today`
 * is refused (`DAY_IN_FUTURE`). Returns the last-in-touch day as it now stands.
 */
export function setLastInTouch(
  db: SqlDatabase,
  contactId: number,
  day: string | null,
  today: string,
  now: Date = new Date(),
): LastInTouch | null {
  const clean = day === null ? null : cleanDay(day);
  if (clean !== null && clean > cleanDay(today)) {
    throw new UsageError("the day is after today", "DAY_IN_FUTURE");
  }
  return db.transaction(() => {
    if (!db.get("SELECT 1 FROM contacts WHERE id = $id", { id: contactId })) {
      throw new ContactNotFoundError(contactId);
    }
    putLastInTouch(
      db,
      contactId,
      clean === null ? null : { day: clean, updatedAt: now.toISOString() },
    );
    return lastInTouch(db, contactId);
  });
}

/** The day the user was last in touch with someone, and where it came from; null when unknown. */
export function lastInTouch(db: SqlDatabase, contactId: number): LastInTouch | null {
  const r = db.get<{ exported: string | null; mine: string | null }>(
    `SELECT (SELECT substr(MAX(occurred_at), 1, 10) FROM interactions WHERE contact_id = $id)
              AS exported,
            (SELECT day FROM last_in_touch WHERE contact_id = $id) AS mine`,
    { id: contactId },
  );
  return later(r?.exported ?? null, r?.mine ?? null);
}

/** Everyone's last-in-touch day, by contact id. People with none are left out. */
export function lastInTouchById(db: SqlDatabase): Map<number, LastInTouch> {
  const out = new Map<number, LastInTouch>();
  for (const r of db.all<{ id: number; exported: string | null; mine: string | null }>(
    `SELECT c.id,
            (SELECT substr(MAX(i.occurred_at), 1, 10) FROM interactions i WHERE i.contact_id = c.id)
              AS exported,
            l.day AS mine
       FROM contacts c LEFT JOIN last_in_touch l ON l.contact_id = c.id`,
  )) {
    const t = later(r.exported, r.mine);
    if (t) out.set(r.id, t);
  }
  return out;
}

/**
 * Who the user has drifted apart from. `minDays` picks a bucket to list (null lists no one, but
 * still counts every bucket). People with no known day are never in a bucket.
 */
export function timeApart(
  db: SqlDatabase,
  opts: { today: string; minDays?: number | null; limit?: number },
): TimeApart {
  const today = cleanDay(opts.today);
  const minDays = opts.minDays ?? null;
  if (minDays !== null && !isTimeApartBucket(minDays)) {
    throw new UsageError(`days apart must be one of ${TIME_APART_BUCKETS.join(", ")}`);
  }
  const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? MAX_TIME_APART)), MAX_TIME_APART);
  const rows = db.all<{
    id: number;
    first_name: string | null;
    last_name: string | null;
    profile_url: string | null;
    company: string | null;
    title: string | null;
    exported: string | null;
    mine: string | null;
  }>(
    `SELECT c.id, c.first_name, c.last_name, c.profile_url, cur.company, cur.title,
            (SELECT substr(MAX(i.occurred_at), 1, 10) FROM interactions i WHERE i.contact_id = c.id)
              AS exported,
            l.day AS mine
       FROM contacts c
       LEFT JOIN last_in_touch l ON l.contact_id = c.id
       LEFT JOIN current_employment cur ON cur.contact_id = c.id`,
  );
  const counts = TIME_APART_BUCKETS.map((b) => ({ minDays: b, count: 0 }));
  const people: TimeApartRow[] = [];
  let known = 0;
  for (const r of rows) {
    const t = later(r.exported, r.mine);
    if (!t) continue;
    let days: number;
    try {
      days = daysBetween(t.day, today);
    } catch {
      continue; // not a day: never stored by rolodex, but a damaged file shouldn't break the list
    }
    known++;
    if (days < 0) continue; // after today, from an odd export date: in no bucket
    for (const c of counts) if (inBucket(days, c.minDays)) c.count++;
    if (minDays === null || !inBucket(days, minDays)) continue;
    people.push({
      id: r.id,
      name: displayName(r.first_name, r.last_name, r.profile_url),
      profileUrl: r.profile_url,
      company: r.company,
      title: r.title,
      day: t.day,
      source: t.source,
      days,
    });
  }
  people.sort((a, b) => a.days - b.days || a.name.localeCompare(b.name) || a.id - b.id);
  return {
    today,
    minDays: minDays as TimeApartBucket | null,
    people: people.slice(0, limit),
    total: people.length,
    counts,
    known,
  };
}

/** How many hand-set days are stored. */
export const handSetCount = (db: SqlDatabase): number =>
  (db.get<{ n: number }>("SELECT COUNT(*) AS n FROM last_in_touch") as { n: number }).n;
