// Job applications linked to people (F-212): the company, the job, the day, how the user
// applied and how far it got, plus who referred them, the recruiter and who they talked to.
// Rolodex keeps stages, dates and links only, never message or job-description text.
import { RolodexError, UsageError } from "./errors";
import { displayName } from "./normalize";
import { cleanDay, getOutreach, localDay, type OutreachStage } from "./outreach";
import { cleanCompany, cleanTitle, oneLine } from "./roles";
import type { SqlDatabase } from "./sql";

export const APPLICATION_STAGES = [
  "applied",
  "screening",
  "interview",
  "offer",
  "accepted",
  "rejected",
  "withdrawn",
  "no_reply",
] as const;
export type ApplicationStage = (typeof APPLICATION_STAGES)[number];

/** How the user applied. */
export const APPLICATION_CHANNELS = ["referral", "recruiter", "network", "direct"] as const;
export type ApplicationChannel = (typeof APPLICATION_CHANNELS)[number];

/** What a person did for an application. */
export const APPLICATION_PARTS = ["referrer", "recruiter", "contact"] as const;
export type ApplicationPart = (typeof APPLICATION_PARTS)[number];

export const MAX_APPLICATIONS_LIST = 200;
export const MAX_APPLICATION_PEOPLE = 20;

const OPEN: readonly ApplicationStage[] = ["applied", "screening", "interview", "offer"];
/** Stages that count as having reached each step of the report. */
const REACHED = {
  screening: ["screening", "interview", "offer", "accepted"],
  interview: ["interview", "offer", "accepted"],
  offer: ["offer", "accepted"],
} as const;

export const isApplicationStage = (s: unknown): s is ApplicationStage =>
  typeof s === "string" && (APPLICATION_STAGES as readonly string[]).includes(s);
export const isChannel = (s: unknown): s is ApplicationChannel =>
  typeof s === "string" && (APPLICATION_CHANNELS as readonly string[]).includes(s);
export const isPart = (s: unknown): s is ApplicationPart =>
  typeof s === "string" && (APPLICATION_PARTS as readonly string[]).includes(s);
export const isOpenStage = (s: ApplicationStage): boolean => OPEN.includes(s);

export interface ApplicationEvent {
  stage: ApplicationStage;
  on: string;
}

export interface ApplicationPerson {
  id: number;
  name: string;
  profileUrl: string | null;
  part: ApplicationPart;
  /** Where asking this person for help stands, if it is tracked. */
  outreach: { stage: OutreachStage; stageOn: string } | null;
}

export interface Application {
  id: number;
  company: string;
  jobTitle: string | null;
  appliedOn: string;
  channel: ApplicationChannel;
  stage: ApplicationStage;
  stageOn: string;
  createdAt: string;
  updatedAt: string;
  /** Every stage change, oldest first. */
  events: ApplicationEvent[];
  people: ApplicationPerson[];
}

export interface NewApplication {
  company: string;
  jobTitle?: string | null;
  /** `YYYY-MM-DD`; today by default. */
  appliedOn?: string;
  /** Worked out from the people when not given (see `defaultChannel`). */
  channel?: string;
  people?: { contactId: number; part: string }[];
}

export interface ApplicationChange {
  stage?: string;
  /** The day of the stage change (`YYYY-MM-DD`); today by default. */
  on?: string;
  channel?: string;
  /** Blank or null clears it. */
  jobTitle?: string | null;
}

export interface ApplicationRow {
  id: number;
  company: string;
  jobTitle: string | null;
  appliedOn: string;
  channel: ApplicationChannel;
  stage: ApplicationStage;
  stageOn: string;
  open: boolean;
  people: { id: number; name: string; part: ApplicationPart }[];
}

export interface ApplicationList {
  /** Every application. */
  total: number;
  /** How many are still open (applied, screening, interview or offer). */
  open: number;
  applications: ApplicationRow[];
}

/** For one channel: how many applications, and how many reached each step (at any time). */
export interface ChannelReport {
  channel: ApplicationChannel;
  applications: number;
  screening: number;
  interview: number;
  offer: number;
}

const usage = (what: string, values: readonly string[], code: string) =>
  new UsageError(`${what} must be one of ${values.join(", ")}`, code);

function cleanStage(raw: string): ApplicationStage {
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!isApplicationStage(s)) throw usage("stage", APPLICATION_STAGES, "BAD_APPLICATION_STAGE");
  return s;
}

function cleanChannel(raw: string): ApplicationChannel {
  const s = raw.trim().toLowerCase();
  if (!isChannel(s)) throw usage("channel", APPLICATION_CHANNELS, "BAD_CHANNEL");
  return s;
}

function cleanPart(raw: string): ApplicationPart {
  const s = raw.trim().toLowerCase();
  if (!isPart(s)) throw usage("part", APPLICATION_PARTS, "BAD_PART");
  return s;
}

/** The company of an application: required, on one line. */
function cleanAppCompany(raw: string): { name: string; norm: string } {
  if (oneLine(raw) === "") throw new UsageError("a company is required", "COMPANY_REQUIRED");
  return cleanCompany(raw);
}

/** A referrer means a referral, else a recruiter, else anyone you talked to means your network. */
export function defaultChannel(parts: readonly ApplicationPart[]): ApplicationChannel {
  if (parts.includes("referrer")) return "referral";
  if (parts.includes("recruiter")) return "recruiter";
  if (parts.length > 0) return "network";
  return "direct";
}

class NoApplicationError extends RolodexError {
  readonly applicationId: number;
  constructor(applicationId: number) {
    super("no such application", "NO_APPLICATION");
    this.applicationId = applicationId;
  }
}

type AppDbRow = Omit<Application, "events" | "people">;

const APP_COLUMNS = `id, company, job_title AS jobTitle, applied_on AS appliedOn, channel, stage,
  stage_on AS stageOn, created_at AS createdAt, updated_at AS updatedAt`;

function peopleOf(db: SqlDatabase, applicationId: number): ApplicationPerson[] {
  const rows = db.all<{
    id: number;
    first_name: string | null;
    last_name: string | null;
    profile_url: string | null;
    part: ApplicationPart;
  }>(
    `SELECT c.id, c.first_name, c.last_name, c.profile_url, p.part
       FROM application_people p JOIN contacts c ON c.id = p.contact_id
      WHERE p.application_id = $id`,
    { id: applicationId },
  );
  const order = (p: ApplicationPart) => APPLICATION_PARTS.indexOf(p);
  return rows
    .map((r): ApplicationPerson => {
      const o = getOutreach(db, r.id);
      return {
        id: r.id,
        name: displayName(r.first_name, r.last_name, r.profile_url),
        profileUrl: r.profile_url,
        part: r.part,
        outreach: o ? { stage: o.stage, stageOn: o.stageOn } : null,
      };
    })
    .sort((a, b) => order(a.part) - order(b.part) || a.name.localeCompare(b.name) || a.id - b.id);
}

export function getApplication(db: SqlDatabase, id: number): Application | null {
  const row = db.get<AppDbRow>(`SELECT ${APP_COLUMNS} FROM applications WHERE id = $id`, { id });
  if (!row) return null;
  const events = db.all<ApplicationEvent>(
    `SELECT stage, on_day AS "on" FROM application_events
      WHERE application_id = $id ORDER BY on_day, id`,
    { id },
  );
  return { ...row, events, people: peopleOf(db, id) };
}

function mustExist(db: SqlDatabase, id: number): void {
  if (!db.get("SELECT 1 FROM applications WHERE id = $id", { id }))
    throw new NoApplicationError(id);
}

function mustBeContact(db: SqlDatabase, contactId: number): void {
  if (!db.get("SELECT 1 FROM contacts WHERE id = $id", { id: contactId })) {
    throw new RolodexError("no such contact", "CONTACT_NOT_FOUND");
  }
}

/** Link a person, inside the caller's transaction. False if the link was already there. */
function putLink(db: SqlDatabase, id: number, contactId: number, part: ApplicationPart): boolean {
  mustBeContact(db, contactId);
  const added =
    db.run(
      `INSERT OR IGNORE INTO application_people (application_id, contact_id, part)
         VALUES ($id, $cid, $part)`,
      { id, cid: contactId, part },
    ).changes > 0;
  if (added) {
    const n = db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM application_people WHERE application_id = $id",
      { id },
    )?.n;
    if ((n ?? 0) > MAX_APPLICATION_PEOPLE) {
      throw new UsageError(
        `an application can have at most ${MAX_APPLICATION_PEOPLE} people`,
        "TOO_MANY_PEOPLE",
      );
    }
  }
  return added;
}

const touch = (db: SqlDatabase, id: number, now: Date) =>
  db.run("UPDATE applications SET updated_at = $at WHERE id = $id", { id, at: now.toISOString() });

/** Record an application. It starts at "applied", logged on the day applied. */
export function addApplication(
  db: SqlDatabase,
  input: NewApplication,
  now: Date = new Date(),
  today: string = localDay(now),
): Application {
  const company = cleanAppCompany(input.company);
  const jobTitle =
    input.jobTitle === undefined || input.jobTitle === null ? null : cleanTitle(input.jobTitle);
  const appliedOn = cleanDay(input.appliedOn ?? today);
  const people = (input.people ?? []).map((p) => ({
    contactId: p.contactId,
    part: cleanPart(p.part),
  }));
  const channel =
    input.channel === undefined
      ? defaultChannel(people.map((p) => p.part))
      : cleanChannel(input.channel);
  const at = now.toISOString();
  return db.transaction(() => {
    const row = db.get<{ id: number }>(
      `INSERT INTO applications (company, company_norm, job_title, applied_on, channel, stage,
                                 stage_on, created_at, updated_at)
         VALUES ($company, $norm, $title, $on, $channel, 'applied', $on, $at, $at) RETURNING id`,
      { company: company.name, norm: company.norm, title: jobTitle, on: appliedOn, channel, at },
    ) as { id: number };
    db.run(
      "INSERT INTO application_events (application_id, stage, on_day) VALUES ($id, 'applied', $on)",
      { id: row.id, on: appliedOn },
    );
    for (const p of people) putLink(db, row.id, p.contactId, p.part);
    return getApplication(db, row.id) as Application;
  });
}

/**
 * Change the stage, channel or job title. A new stage is an event, on `on` or today. The stage
 * it already has, and values it already has, change nothing.
 */
export function setApplication(
  db: SqlDatabase,
  id: number,
  change: ApplicationChange,
  now: Date = new Date(),
  today: string = localDay(now),
): Application {
  const stage = change.stage === undefined ? undefined : cleanStage(change.stage);
  const on = change.on === undefined ? undefined : cleanDay(change.on);
  const channel = change.channel === undefined ? undefined : cleanChannel(change.channel);
  const jobTitle =
    change.jobTitle === undefined
      ? undefined
      : change.jobTitle === null
        ? null
        : cleanTitle(change.jobTitle);
  const day = cleanDay(today);
  return db.transaction(() => {
    const old = getApplication(db, id);
    if (!old) throw new NoApplicationError(id);
    let changed = false;
    if (stage !== undefined && stage !== old.stage) {
      const stageOn = on ?? day;
      db.run("UPDATE applications SET stage = $stage, stage_on = $on WHERE id = $id", {
        id,
        stage,
        on: stageOn,
      });
      db.run(
        `INSERT OR IGNORE INTO application_events (application_id, stage, on_day)
           VALUES ($id, $stage, $on)`,
        { id, stage, on: stageOn },
      );
      changed = true;
    }
    if (channel !== undefined && channel !== old.channel) {
      db.run("UPDATE applications SET channel = $channel WHERE id = $id", { id, channel });
      changed = true;
    }
    if (jobTitle !== undefined && jobTitle !== old.jobTitle) {
      db.run("UPDATE applications SET job_title = $title WHERE id = $id", { id, title: jobTitle });
      changed = true;
    }
    if (!changed) return old;
    touch(db, id, now);
    return getApplication(db, id) as Application;
  });
}

/** Link a person to an application in a part. Linking them again in the same part changes nothing. */
export function linkPerson(
  db: SqlDatabase,
  id: number,
  contactId: number,
  part: string,
  now: Date = new Date(),
): Application {
  const p = cleanPart(part);
  return db.transaction(() => {
    mustExist(db, id);
    if (putLink(db, id, contactId, p)) touch(db, id, now);
    return getApplication(db, id) as Application;
  });
}

/** Unlink a person: from one part, or from every part when none is given. */
export function unlinkPerson(
  db: SqlDatabase,
  id: number,
  contactId: number,
  part?: string,
  now: Date = new Date(),
): Application {
  const p = part === undefined ? undefined : cleanPart(part);
  return db.transaction(() => {
    mustExist(db, id);
    const removed = db.run(
      `DELETE FROM application_people WHERE application_id = $id AND contact_id = $cid
         ${p === undefined ? "" : "AND part = $part"}`,
      p === undefined ? { id, cid: contactId } : { id, cid: contactId, part: p },
    ).changes;
    if (removed > 0) touch(db, id, now);
    return getApplication(db, id) as Application;
  });
}

/** Remove an application with its history and links. False if there was none. */
export function removeApplication(db: SqlDatabase, id: number): boolean {
  return db.transaction(() => {
    db.run("DELETE FROM application_events WHERE application_id = $id", { id });
    db.run("DELETE FROM application_people WHERE application_id = $id", { id });
    return db.run("DELETE FROM applications WHERE id = $id", { id }).changes > 0;
  });
}

/**
 * Write an application as given (for a restore), with its events and links, inside the caller's
 * transaction. Updates the row `id` when given, else inserts one. Returns its id.
 */
export function putApplication(
  db: SqlDatabase,
  a: Omit<Application, "id" | "people"> & {
    id?: number;
    companyNorm: string;
    people: { contactId: number; part: ApplicationPart }[];
  },
): number {
  const values = {
    company: a.company,
    norm: a.companyNorm,
    title: a.jobTitle,
    appliedOn: a.appliedOn,
    channel: a.channel,
    stage: a.stage,
    stageOn: a.stageOn,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
  let id = a.id;
  if (id === undefined) {
    id = (
      db.get<{ id: number }>(
        `INSERT INTO applications (company, company_norm, job_title, applied_on, channel, stage,
                                   stage_on, created_at, updated_at)
           VALUES ($company, $norm, $title, $appliedOn, $channel, $stage, $stageOn, $createdAt,
                   $updatedAt) RETURNING id`,
        values,
      ) as { id: number }
    ).id;
  } else {
    db.run(
      `UPDATE applications SET company = $company, company_norm = $norm, job_title = $title,
              applied_on = $appliedOn, channel = $channel, stage = $stage, stage_on = $stageOn,
              created_at = $createdAt, updated_at = $updatedAt
        WHERE id = $id`,
      { ...values, id },
    );
  }
  for (const e of a.events) {
    db.run(
      `INSERT OR IGNORE INTO application_events (application_id, stage, on_day)
         VALUES ($id, $stage, $on)`,
      { id, stage: e.stage, on: e.on },
    );
  }
  for (const p of a.people) {
    db.run(
      `INSERT OR IGNORE INTO application_people (application_id, contact_id, part)
         VALUES ($id, $cid, $part)`,
      { id, cid: p.contactId, part: p.part },
    );
  }
  return id;
}

function rowsFor(db: SqlDatabase, where: string, params: Record<string, number>): ApplicationRow[] {
  const apps = db.all<AppDbRow>(`SELECT ${APP_COLUMNS} FROM applications ${where}`, params);
  const links = db.all<{
    application_id: number;
    id: number;
    first_name: string | null;
    last_name: string | null;
    profile_url: string | null;
    part: ApplicationPart;
  }>(
    `SELECT p.application_id, c.id, c.first_name, c.last_name, c.profile_url, p.part
       FROM application_people p JOIN contacts c ON c.id = p.contact_id`,
  );
  const byApp = new Map<number, ApplicationRow["people"]>();
  for (const l of links) {
    const list = byApp.get(l.application_id) ?? [];
    list.push({
      id: l.id,
      name: displayName(l.first_name, l.last_name, l.profile_url),
      part: l.part,
    });
    byApp.set(l.application_id, list);
  }
  const order = (p: ApplicationPart) => APPLICATION_PARTS.indexOf(p);
  return apps
    .map(
      (a): ApplicationRow => ({
        id: a.id,
        company: a.company,
        jobTitle: a.jobTitle,
        appliedOn: a.appliedOn,
        channel: a.channel,
        stage: a.stage,
        stageOn: a.stageOn,
        open: isOpenStage(a.stage),
        people: (byApp.get(a.id) ?? []).sort(
          (x, y) => order(x.part) - order(y.part) || x.name.localeCompare(y.name) || x.id - y.id,
        ),
      }),
    )
    .sort((a, b) => {
      if (a.open !== b.open) return a.open ? -1 : 1;
      if (a.stageOn !== b.stageOn) return a.stageOn < b.stageOn ? 1 : -1;
      return b.id - a.id;
    });
}

/**
 * Applications: open ones first, then the latest stage change first. `limit` is 50 by default,
 * at most 200.
 */
export function listApplications(
  db: SqlDatabase,
  opts: { open?: boolean; limit?: number } = {},
): ApplicationList {
  const limit = Math.min(MAX_APPLICATIONS_LIST, Math.max(1, Math.floor(opts.limit ?? 50)));
  const all = rowsFor(db, "", {});
  const open = all.filter((a) => a.open).length;
  const list = opts.open ? all.filter((a) => a.open) : all;
  return { total: all.length, open, applications: list.slice(0, limit) };
}

/** The applications a person is linked to, with every part they play. */
export function applicationsFor(db: SqlDatabase, contactId: number): ApplicationRow[] {
  return rowsFor(
    db,
    "WHERE id IN (SELECT application_id FROM application_people WHERE contact_id = $cid)",
    { cid: contactId },
  );
}

/**
 * Which channel leads to interviews: per channel, the applications and how many reached
 * screening, an interview and an offer at any time (a later rejection doesn't undo an
 * interview). Channels with no applications are left out.
 */
export function applicationReport(db: SqlDatabase): ChannelReport[] {
  const apps = db.all<{ id: number; channel: ApplicationChannel }>(
    "SELECT id, channel FROM applications",
  );
  const stages = new Map<number, Set<string>>();
  for (const e of db.all<{ id: number; stage: string }>(
    "SELECT application_id AS id, stage FROM application_events UNION SELECT id, stage FROM applications",
  )) {
    const s = stages.get(e.id) ?? new Set<string>();
    s.add(e.stage);
    stages.set(e.id, s);
  }
  const reached = (id: number, step: keyof typeof REACHED) =>
    REACHED[step].some((s) => stages.get(id)?.has(s));
  return APPLICATION_CHANNELS.map((channel): ChannelReport => {
    const mine = apps.filter((a) => a.channel === channel);
    return {
      channel,
      applications: mine.length,
      screening: mine.filter((a) => reached(a.id, "screening")).length,
      interview: mine.filter((a) => reached(a.id, "interview")).length,
      offer: mine.filter((a) => reached(a.id, "offer")).length,
    };
  }).filter((r) => r.applications > 0);
}
