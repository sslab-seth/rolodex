// Asking people for help (F-211): where each conversation stands, and who to follow up with.
// Rolodex keeps stages and dates only, never message text, and never sends anything.
// Drafts are built on demand from the user's pitch and never stored.
import { RolodexError, UsageError } from "./errors";
import { displayName, normalizeCompany } from "./normalize";
import { cleanCompany, oneLine } from "./roles";
import type { SqlDatabase } from "./sql";
import { getSearchRole, targetMatches } from "./targets";

export const OUTREACH_STAGES = [
  "contacted",
  "replied",
  "meeting",
  "referral",
  "applied",
  "closed",
] as const;
export type OutreachStage = (typeof OUTREACH_STAGES)[number];

export const MAX_PITCH_CHARS = 500;
/** Business days from "contacted" to the follow-up. */
export const FOLLOW_UP_DAYS = 5;
export const MAX_OUTREACH_LIST = 200;

export interface OutreachEvent {
  stage: OutreachStage;
  on: string;
}

export interface Outreach {
  stage: OutreachStage;
  company: string | null;
  /** The day the first stage was recorded. */
  startedOn: string;
  /** The day the current stage was reached. */
  stageOn: string;
  /** The day to follow up, or null. */
  followUpOn: string | null;
  updatedAt: string;
  /** Every stage change, oldest first. */
  events: OutreachEvent[];
}

export interface OutreachChange {
  stage?: string;
  /** The day of the stage change (`YYYY-MM-DD`); today by default. */
  on?: string;
  /** Blank or null clears it. */
  company?: string | null;
  /** Null clears it. */
  followUpOn?: string | null;
}

export interface OutreachRow {
  id: number;
  name: string;
  profileUrl: string | null;
  company: string | null;
  stage: OutreachStage;
  stageOn: string;
  followUpOn: string | null;
  due: boolean;
}

export interface OutreachList {
  /** Everyone with an outreach record. */
  total: number;
  /** How many follow-ups are due today or earlier. */
  due: number;
  byStage: Record<OutreachStage, number>;
  people: OutreachRow[];
}

export interface Draft {
  message: string;
  /** A short paragraph the contact can forward as is. */
  blurb: string;
  /** Parts that are placeholders in the text. */
  missing: ("pitch" | "role" | "company")[];
}

export const isStage = (s: unknown): s is OutreachStage =>
  typeof s === "string" && (OUTREACH_STAGES as readonly string[]).includes(s);

function cleanStage(raw: string): OutreachStage {
  const s = raw.trim().toLowerCase();
  if (!isStage(s)) {
    throw new UsageError(`stage must be one of ${OUTREACH_STAGES.join(", ")}`, "BAD_STAGE");
  }
  return s;
}

/** The user's own day, from the local clock. Core functions take it as `today`. */
export function localDay(now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real `YYYY-MM-DD` day, trimmed. Throws `BAD_DATE` (without quoting the input) otherwise. */
export function cleanDay(raw: string): string {
  const s = raw.trim();
  const m = DAY.exec(s);
  const bad = () => new UsageError("a date must be a real day written YYYY-MM-DD", "BAD_DATE");
  if (!m) throw bad();
  const d = new Date(Date.UTC(0, 0, 1));
  d.setUTCFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number(m[1]) < 1 || d.toISOString().slice(0, 10) !== s) throw bad();
  return s;
}

/** The day `n` business days after `day` (before it when `n` is negative): Saturday and Sunday skipped, no holidays. */
export function addBusinessDays(day: string, n: number): string {
  const d = new Date(`${cleanDay(day)}T00:00:00Z`);
  const step = n < 0 ? -1 : 1;
  let left = Math.abs(n);
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + step);
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

/** The day `n` calendar days after `day` (before it when `n` is negative). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${cleanDay(day)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both `YYYY-MM-DD`); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const ms = (day: string) => Date.parse(`${cleanDay(day)}T00:00:00Z`);
  return Math.round((ms(to) - ms(from)) / 86_400_000);
}

type OutreachDbRow = {
  stage: OutreachStage;
  company: string | null;
  startedOn: string;
  stageOn: string;
  followUpOn: string | null;
  updatedAt: string;
};

export function getOutreach(db: SqlDatabase, contactId: number): Outreach | null {
  const row = db.get<OutreachDbRow>(
    `SELECT stage, company, started_on AS startedOn, stage_on AS stageOn,
            follow_up_on AS followUpOn, updated_at AS updatedAt
       FROM outreach WHERE contact_id = $id`,
    { id: contactId },
  );
  if (!row) return null;
  const events = db.all<OutreachEvent>(
    `SELECT stage, on_day AS "on" FROM outreach_events WHERE contact_id = $id ORDER BY on_day, id`,
    { id: contactId },
  );
  return { ...row, events };
}

/** Write a contact's outreach row as given and add its events (duplicates are skipped). No transaction. */
export function putOutreach(db: SqlDatabase, contactId: number, o: Outreach): void {
  db.run(
    `INSERT INTO outreach (contact_id, stage, company, started_on, stage_on, follow_up_on, updated_at)
       VALUES ($id, $stage, $company, $started, $stageOn, $followUp, $at)
       ON CONFLICT (contact_id) DO UPDATE SET
         stage = excluded.stage, company = excluded.company, started_on = excluded.started_on,
         stage_on = excluded.stage_on, follow_up_on = excluded.follow_up_on,
         updated_at = excluded.updated_at`,
    {
      id: contactId,
      stage: o.stage,
      company: o.company,
      started: o.startedOn,
      stageOn: o.stageOn,
      followUp: o.followUpOn,
      at: o.updatedAt,
    },
  );
  for (const e of o.events) {
    db.run(
      "INSERT OR IGNORE INTO outreach_events (contact_id, stage, on_day) VALUES ($id, $stage, $on)",
      { id: contactId, stage: e.stage, on: e.on },
    );
  }
}

/**
 * Record a stage, or change the company or follow-up date. A new stage is an event: "contacted"
 * sets a follow-up 5 business days later, later stages clear it, unless `followUpOn` is given;
 * "closed" always clears it. The stage it already has changes nothing. Without a stage, a
 * contact with no outreach yet is `NO_OUTREACH`.
 */
export function setOutreach(
  db: SqlDatabase,
  contactId: number,
  change: OutreachChange,
  now: Date = new Date(),
  today: string = localDay(now),
): Outreach {
  const stage = change.stage === undefined ? undefined : cleanStage(change.stage);
  const on = change.on === undefined ? undefined : cleanDay(change.on);
  const followUp =
    change.followUpOn === undefined || change.followUpOn === null
      ? change.followUpOn
      : cleanDay(change.followUpOn);
  const company =
    change.company === undefined || change.company === null
      ? change.company
      : oneLine(change.company) === ""
        ? null
        : cleanCompany(change.company).name;
  const day = cleanDay(today);
  return db.transaction(() => {
    if (!db.get("SELECT 1 FROM contacts WHERE id = $id", { id: contactId })) {
      throw new RolodexError("no such contact", "CONTACT_NOT_FOUND");
    }
    const old = getOutreach(db, contactId);
    if (old === null && stage === undefined) {
      throw new RolodexError("no outreach is recorded for that person", "NO_OUTREACH");
    }
    const events: OutreachEvent[] = [];
    let next: Omit<Outreach, "events" | "updatedAt">;
    if (old === null) {
      const s = stage as OutreachStage;
      const stageOn = on ?? day;
      const current =
        db.get<{ company: string | null }>(
          "SELECT company FROM current_employment WHERE contact_id = $id",
          { id: contactId },
        )?.company ?? null;
      next = {
        stage: s,
        company: company === undefined ? current : company,
        startedOn: stageOn,
        stageOn,
        followUpOn: followUpFor(s, stageOn, followUp),
      };
      events.push({ stage: s, on: stageOn });
    } else {
      next = {
        stage: old.stage,
        company: company === undefined ? old.company : company,
        startedOn: old.startedOn,
        stageOn: old.stageOn,
        followUpOn: old.followUpOn,
      };
      if (stage !== undefined && stage !== old.stage) {
        next.stage = stage;
        next.stageOn = on ?? day;
        next.followUpOn = followUpFor(stage, next.stageOn, followUp);
        events.push({ stage, on: next.stageOn });
      } else if (followUp !== undefined && next.stage !== "closed") {
        next.followUpOn = followUp;
      }
      if (
        events.length === 0 &&
        next.company === old.company &&
        next.followUpOn === old.followUpOn
      ) {
        return old;
      }
    }
    putOutreach(db, contactId, { ...next, updatedAt: now.toISOString(), events });
    return getOutreach(db, contactId) as Outreach;
  });
}

function followUpFor(
  stage: OutreachStage,
  stageOn: string,
  given: string | null | undefined,
): string | null {
  if (stage === "closed") return null;
  if (given !== undefined) return given;
  return stage === "contacted" ? addBusinessDays(stageOn, FOLLOW_UP_DAYS) : null;
}

/** Stop tracking outreach with someone: removes the record and its events. False if there was none. */
export function clearOutreach(db: SqlDatabase, contactId: number): boolean {
  return db.transaction(() => {
    db.run("DELETE FROM outreach_events WHERE contact_id = $id", { id: contactId });
    return db.run("DELETE FROM outreach WHERE contact_id = $id", { id: contactId }).changes > 0;
  });
}

const STAGE_ORDER = new Map<string, number>(OUTREACH_STAGES.map((s, i) => [s, i]));

/**
 * Everyone with an outreach record: due follow-ups first (oldest first), then by stage,
 * then the latest stage change, then name and id. `limit` is 50 by default, at most 200.
 */
export function listOutreach(
  db: SqlDatabase,
  opts: { today: string; dueOnly?: boolean; limit?: number },
): OutreachList {
  const today = cleanDay(opts.today);
  const limit = Math.min(MAX_OUTREACH_LIST, Math.max(1, Math.floor(opts.limit ?? 50)));
  const rows = db.all<{
    id: number;
    first_name: string | null;
    last_name: string | null;
    profile_url: string | null;
    company: string | null;
    stage: OutreachStage;
    stageOn: string;
    followUpOn: string | null;
  }>(
    `SELECT c.id, c.first_name, c.last_name, c.profile_url, o.company, o.stage,
            o.stage_on AS stageOn, o.follow_up_on AS followUpOn
       FROM outreach o JOIN contacts c ON c.id = o.contact_id`,
  );
  const byStage = Object.fromEntries(OUTREACH_STAGES.map((s) => [s, 0])) as Record<
    OutreachStage,
    number
  >;
  const all = rows.map((r): OutreachRow => {
    if (isStage(r.stage)) byStage[r.stage]++;
    return {
      id: r.id,
      name: displayName(r.first_name, r.last_name, r.profile_url),
      profileUrl: r.profile_url,
      company: r.company,
      stage: r.stage,
      stageOn: r.stageOn,
      followUpOn: r.followUpOn,
      due: r.followUpOn !== null && r.followUpOn <= today,
    };
  });
  all.sort((a, b) => {
    if (a.due !== b.due) return a.due ? -1 : 1;
    if (a.due && a.followUpOn !== b.followUpOn) {
      return (a.followUpOn as string) < (b.followUpOn as string) ? -1 : 1;
    }
    const sa = STAGE_ORDER.get(a.stage) ?? 99;
    const sb = STAGE_ORDER.get(b.stage) ?? 99;
    if (sa !== sb) return sa - sb;
    if (a.stageOn !== b.stageOn) return a.stageOn < b.stageOn ? 1 : -1;
    return a.name.localeCompare(b.name) || a.id - b.id;
  });
  const due = all.filter((p) => p.due).length;
  const people = (opts.dueOnly ? all.filter((p) => p.due) : all).slice(0, limit);
  return { total: all.length, due, byStage, people };
}

/** The user's pitch on one line, or null when blank. Too long is `PITCH_TOO_LONG`. */
export function cleanPitch(raw: string): string | null {
  const s = oneLine(raw);
  if (s.length > MAX_PITCH_CHARS) {
    throw new UsageError(
      `a pitch can have at most ${MAX_PITCH_CHARS} characters`,
      "PITCH_TOO_LONG",
    );
  }
  return s === "" ? null : s;
}

/** One or two sentences about the user, for drafts. Null when not set. */
export function getPitch(db: SqlDatabase): string | null {
  return db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'pitch'")?.value ?? null;
}

/** Set the pitch; blank clears it. One statement, so it is safe inside a transaction. */
export function setPitch(db: SqlDatabase, raw: string): string | null {
  const pitch = cleanPitch(raw);
  if (pitch === null) db.run("DELETE FROM meta WHERE key = 'pitch'");
  else {
    db.run(
      `INSERT INTO meta (key, value) VALUES ('pitch', $pitch)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      { pitch },
    );
  }
  return pitch;
}

/** The role the user is after at a company: the matching target's own role, else the search role. */
function roleFor(db: SqlDatabase, company: string | null): string | null {
  if (company !== null) {
    const norm = normalizeCompany(company);
    const targets = db.all<{ norm: string; role: string | null }>(
      "SELECT name_norm AS norm, role FROM targets WHERE role IS NOT NULL ORDER BY id",
    );
    const own = targets.find((t) => norm !== "" && targetMatches(t.norm, norm));
    if (own?.role) return own.role;
  }
  return getSearchRole(db);
}

const article = (word: string) => (/^[aeiou]/i.test(word) ? "an" : "a");

/**
 * A short message asking a contact for help, with a blurb they can forward. Built from the
 * pitch, the role wanted at the company and the company; missing parts are bracketed
 * placeholders listed in `missing`. Never stored. Null when there is no such contact.
 */
export function draftMessage(db: SqlDatabase, contactId: number): Draft | null {
  const c = db.get<{
    first_name: string | null;
    last_name: string | null;
    profile_url: string | null;
  }>("SELECT first_name, last_name, profile_url FROM contacts WHERE id = $id", {
    id: contactId,
  });
  if (!c) return null;
  const company =
    db.get<{ company: string | null }>("SELECT company FROM outreach WHERE contact_id = $id", {
      id: contactId,
    })?.company ??
    db.get<{ company: string | null }>(
      "SELECT company FROM current_employment WHERE contact_id = $id",
      { id: contactId },
    )?.company ??
    null;
  const role = roleFor(db, company);
  const pitch = getPitch(db);
  const missing: Draft["missing"] = [];
  if (pitch === null) missing.push("pitch");
  if (role === null) missing.push("role");
  if (company === null) missing.push("company");
  const p = pitch ?? "[a sentence about you]";
  const r = role ?? "[the role you're after]";
  const co = company ?? "[the company]";
  const first = c.first_name?.trim() || displayName(c.first_name, c.last_name, c.profile_url);
  const blurb = `${p} I'm interested in ${r} roles at ${co}${co.endsWith(".") ? "" : "."}`;
  const message =
    `Hi ${first},\n\n` +
    `I'm looking for ${article(r)} ${r} role, and ${co} is high on my list. ${p}\n\n` +
    "Would you be open to a short call, or to passing the note below to the right person? " +
    "Thank you either way.\n\n" +
    blurb;
  return { message, blurb, missing };
}
