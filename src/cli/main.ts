#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import pkg from "../../package.json" with { type: "json" };
import {
  type Application,
  addApplication,
  addPerson,
  addTarget,
  applicationReport,
  type ContactDetail,
  clearOutreach,
  createBackup,
  dataSummary,
  defaultDbPath,
  deletePerson,
  dismissMerge,
  draftMessage,
  editPerson,
  everyone,
  everyoneCsv,
  fillInList,
  findTarget,
  formatBytes,
  getApplication,
  getOutreach,
  getPitch,
  getSearchRole,
  importExport,
  isDeletedLink,
  isThin,
  linkPerson,
  listApplications,
  listOutreach,
  listTargets,
  localDay,
  lostTouch,
  MAX_RECONNECT,
  mergePeople,
  mergeSuggestions,
  type Outreach,
  openDb,
  openExport,
  type PathReason,
  PersonExistsError,
  personRecord,
  previewMerge,
  type ReconnectReason,
  RolodexError,
  readBackupFile,
  reconnectList,
  recordBackup,
  removeApplication,
  removeTarget,
  restoreBackup,
  type SqlDatabase,
  setApplication,
  setNote,
  setOutreach,
  setPitch,
  setRole,
  setSearchRole,
  setTargetRole,
  show,
  showById,
  skipReconnect,
  stats,
  type TargetRow,
  UsageError,
  undeletePerson,
  unlinkPerson,
  unskipReconnect,
  where,
  whoAt,
  writeBackupFile,
} from "../core/bun";
import { printJson, printTable } from "./format";

export interface Io {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  env: Record<string, string | undefined>;
  /** Opens a folder in the system's file manager; resolves false if that failed. */
  openFolder?: (dir: string) => Promise<boolean>;
}

const defaultIo: Io = {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  env: process.env,
  openFolder,
};

/** Open a folder with the platform's file manager. Never throws: false when it couldn't start. */
function openFolder(dir: string): Promise<boolean> {
  const cmd =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, [dir], { detached: true, stdio: "ignore" });
      child.once("spawn", () => {
        child.unref();
        resolve(true);
      });
      child.once("error", () => resolve(false));
    } catch {
      resolve(false);
    }
  });
}

/** A file's size, or 0 when it doesn't exist. */
function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

const HELP = `rolodex ${pkg.version}: your LinkedIn network, offline

Usage:
  rolodex import <zip-or-folder> [--export-date YYYY-MM-DD]
  rolodex who-at <company...> [--current-only]
  rolodex lost-touch [--days N] [--limit N]
  rolodex where [--limit N]
  rolodex show <name|profile-url>
  rolodex add <first> <last> | --first "..." --last "..." [--company "..."] [--title "..."] [--url <profile-url>] [--how "..."]
  rolodex edit <who> [--first "..."] [--last "..."] [--url <profile-url>] [--how "..."]
  rolodex delete <who> [--yes]
  rolodex undelete <profile-url>
  rolodex merge [<id> <id> [--yes | --not-same]]
  rolodex export-person <who> [file.json]
  rolodex everyone [--filter "..."] [--limit N] [--offset N] | --csv [file.csv [--yes]]
  rolodex stats
  rolodex data [--open]
  rolodex note <name|profile-url> --text "..." | --clear
  rolodex strength <name|profile-url> <1-5|clear>
  rolodex role <name|profile-url> [--company "..."] [--title "..."] | --clear
  rolodex fill [--limit N]
  rolodex search-role ["<role>" | --clear]
  rolodex target add <company...> [--role "..."]
  rolodex target role <company...> [--role "..." | --clear]
  rolodex target remove <company...>
  rolodex target list
  rolodex reach <who> [--stage S] [--on YYYY-MM-DD] [--company "..."]
                [--follow-up YYYY-MM-DD | --no-follow-up] | --clear
  rolodex outreach [--due] [--limit N]
  rolodex reconnect [--limit N]
  rolodex reconnect skip <who> | unskip <who>
  rolodex pitch ["..." | --clear]
  rolodex apply <company...> [--title "..."] [--on YYYY-MM-DD]
                [--via referral|recruiter|network|direct]
                [--referrer <who>] [--recruiter <who>] [--contact <who>]
  rolodex application <id> [--stage S] [--on YYYY-MM-DD] [--via C] [--title "..."]
                [--link <who> --as referrer|recruiter|contact] [--unlink <who>]
                | --remove [--yes]
  rolodex applications [--open] [--report] [--limit N]
  rolodex draft <who>
  rolodex backup <file.json>
  rolodex restore <file.json>
  rolodex mcp [--allow-changes]

<who> is a name, a profile URL or #id (the id from rolodex merge or --json).

Global options:
  --db <path>   Database file (default: $ROLODEX_DB, $XDG_DATA_HOME/rolodex/rolodex.db,
                %LOCALAPPDATA%\\rolodex\\rolodex.db on Windows,
                or ~/.local/share/rolodex/rolodex.db)
  --json        Print JSON instead of a table
  -h, --help    Show this help
  -v, --version Show the version

Since December 20, 2026, LinkedIn exports list no company or title. "rolodex fill"
lists the people worth filling in first; "rolodex role" saves what you know, and no
import ever changes it.

People you add by hand are not LinkedIn connections. "rolodex merge" lists people who
may be the same person and merges them only when you add --yes. "rolodex delete --yes"
removes a person; rolodex remembers a one-way hash of their link so no later import
brings them back ("rolodex undelete <profile-url>" lifts it; someone with no profile
link can't be undeleted that way: add them again by hand).

"rolodex search-role" says which job you're after, so "rolodex target list" ranks the
people at each company by how close their title is to it, and says why. "rolodex target
role" sets a different one for one company; --clear goes back to the search-wide role.

"rolodex reach" records where asking someone for help stands: contacted, replied,
meeting, referral, applied or closed. "Contacted" sets a follow-up 5 business days
later, and "rolodex outreach --due" lists who to follow up with today. "rolodex draft"
writes a short message from your pitch ("rolodex pitch"). Rolodex records stages and
dates, never messages, and sends nothing: you send the message yourself.

"rolodex reconnect" lists a few people worth getting back in touch with this week:
no contact in 90 days or more, and a reason to write now (they work at one of your
targets or used to, changed jobs, your connection anniversary is this week, or you
used to talk often). People you're already reaching out to, or who are part of an open
application, aren't listed. "rolodex reconnect skip <who>" hides someone for 7 days.

"rolodex apply" records a job application and the people behind it: who referred
you, the recruiter, and anyone you talked to (each option can repeat). How you applied
comes from them unless you give --via. "rolodex application <id> --stage interview"
moves it on: applied, screening, interview, offer, accepted, rejected, withdrawn or
no_reply. "rolodex applications --report" shows which way of applying gets you
interviews. Rolodex keeps stages, dates and links, never the job ad or messages.

"rolodex everyone" lists every person by name, 100 at a time (--limit up to 200,
--offset to page on), filtered by name or current company. --csv writes everyone to a
spreadsheet file, whatever the filter, with email addresses where rolodex has them; with
no file it goes to standard output. Anyone who has the file can read it.

"rolodex data" shows what rolodex stores about your network, where the file is, its
size and when you last backed it up; --open opens its folder. The web app keeps its own
data in your browser; move notes between the two with rolodex backup and rolodex restore.

A backup holds your notes, roles, strengths, targets, the roles you're after, outreach, your pitch, applications and the people you added, which no LinkedIn export
can bring back. Anyone who has the file can read it.

"rolodex mcp" lets an AI assistant ask about your network; its answers go to that
assistant's provider. It is read-only unless you pass --allow-changes. For Claude Code:
  claude mcp add rolodex -- rolodex mcp

Rolodex makes no network calls. Request your export at
https://www.linkedin.com/mypreferences/d/download-my-data
`;

const OPTIONS = {
  db: { type: "string" },
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
  "export-date": { type: "string" },
  "current-only": { type: "boolean" },
  days: { type: "string" },
  limit: { type: "string" },
  text: { type: "string" },
  company: { type: "string" },
  title: { type: "string" },
  clear: { type: "boolean" },
  "allow-changes": { type: "boolean" },
  url: { type: "string" },
  how: { type: "string" },
  first: { type: "string" },
  last: { type: "string" },
  yes: { type: "boolean" },
  "not-same": { type: "boolean" },
  role: { type: "string" },
  stage: { type: "string" },
  on: { type: "string" },
  "follow-up": { type: "string" },
  "no-follow-up": { type: "boolean" },
  due: { type: "boolean" },
  open: { type: "boolean" },
  via: { type: "string" },
  referrer: { type: "string", multiple: true },
  recruiter: { type: "string", multiple: true },
  contact: { type: "string", multiple: true },
  link: { type: "string" },
  as: { type: "string" },
  unlink: { type: "string" },
  remove: { type: "boolean" },
  report: { type: "boolean" },
  filter: { type: "string" },
  offset: { type: "string" },
  csv: { type: "boolean" },
} as const;

/** Which command-specific flags each command accepts. */
const COMMAND_FLAGS: Record<string, string[]> = {
  import: ["export-date"],
  "who-at": ["current-only"],
  "lost-touch": ["days", "limit"],
  where: ["limit"],
  show: [],
  stats: [],
  data: ["open"],
  note: ["text", "clear"],
  strength: [],
  role: ["company", "title", "clear"],
  fill: ["limit"],
  target: ["role", "clear"],
  "search-role": ["clear"],
  backup: [],
  restore: [],
  mcp: ["allow-changes"],
  add: ["first", "last", "company", "title", "url", "how"],
  edit: ["first", "last", "url", "how"],
  delete: ["yes"],
  undelete: [],
  merge: ["yes", "not-same"],
  "export-person": [],
  everyone: ["filter", "limit", "offset", "csv", "yes"],
  reach: ["stage", "on", "company", "follow-up", "no-follow-up", "clear"],
  outreach: ["due", "limit"],
  reconnect: ["limit"],
  pitch: ["clear"],
  draft: [],
  apply: ["title", "on", "via", "referrer", "recruiter", "contact"],
  application: ["stage", "on", "via", "title", "link", "as", "unlink", "remove", "yes"],
  applications: ["open", "report", "limit"],
};
const GLOBAL_FLAGS = new Set(["db", "json", "help", "version"]);

function wholeNumber(value: string, flag: string): number {
  if (!/^\d+$/.test(value)) throw new UsageError(`--${flag} must be a whole number`);
  return Number(value);
}

function positiveInt(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || Number(value) < 1) {
    throw new UsageError(`--${flag} must be a positive whole number`);
  }
  return Number(value);
}

/** The one person a name or profile URL means. Unlike `show`, a list is not an answer here. */
function onePerson(db: SqlDatabase, query: string): ContactDetail {
  const byId = /^#(\d+)$/.exec(query.trim());
  if (byId) {
    const c = showById(db, Number(byId[1]));
    if (!c) throw new RolodexError("no one has that id");
    return c;
  }
  const found = show(db, query);
  if (!Array.isArray(found)) return found;
  if (found.length === 0) throw new RolodexError("no one matches that name or profile URL");
  throw new RolodexError(
    `${found.length} people match; use a full name or profile URL or #id (rolodex show --json lists ids)`,
  );
}

const strengthText = (p: { strength: number | null; estimate: number }) =>
  p.strength === null ? `${p.estimate} (estimate)` : String(p.strength);

const MONTH = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** A `YYYY-MM-DD` day as "2 January". */
const dayAndMonth = (day: string) =>
  `${Number(day.slice(8))} ${MONTH_NAMES[Number(day.slice(5, 7)) - 1]}`;

/** Why someone is on the reconnect list, in plain words. */
export function reconnectReasonText(r: ReconnectReason, daysSince: number | null): string {
  switch (r.kind) {
    case "target_current":
      return `works at ${r.company}, one of your targets`;
    case "target_former":
      return `used to work at ${r.company}, one of your targets`;
    case "job_change":
      return `moved to ${r.company}`;
    case "anniversary":
      return `connected ${r.years} year${r.years === 1 ? "" : "s"} ago on ${dayAndMonth(r.day)}`;
    case "lost_touch":
      return daysSince === null
        ? "you used to talk often"
        : `you used to talk often; last ${daysSince} days ago`;
  }
}

/** One reason a person is a good path into a target, in plain words. Never quotes a note. */
export function reasonText(r: PathReason, role: string): string {
  switch (r.kind) {
    case "strength":
      if (!r.yours) return `estimated ${r.value} of 5`;
      return r.value >= 4
        ? `you know them well (${r.value} of 5, yours)`
        : `strength ${r.value} of 5 (yours)`;
    case "former":
      return "used to work there";
    case "role":
      return r.closeness === "same"
        ? `same role as the ${role} you're after`
        : `related to the ${role} you're after`;
    case "no-title":
      return "no title on record: fill it in";
    case "lead":
      return "senior: may be hiring";
    case "recent":
      return "in touch in the last year";
    case "contact":
      return `last in touch ${MONTH.format(Date.parse(r.last))}`;
    case "no-contact":
      return "no messages on record";
    case "added-by-you":
      return "you added them";
  }
}

/** Below the target table: the role each is ranked for, and why the best path is first. */
function whyLines(rows: TargetRow[], today: string): string {
  const lines: string[] = [];
  for (const t of rows) {
    const best = t.paths[0];
    if (!best && !t.rankedFor) continue;
    lines.push(`${t.name}:`);
    if (t.rankedFor) {
      lines.push(
        `  Ranked for: ${t.rankedFor.title} (${t.rankedFor.source === "search" ? "your search" : "this company"})`,
      );
    }
    if (best) {
      const role = t.rankedFor?.title ?? "";
      const o = best.outreach;
      const stage = o
        ? ` (${[o.stage, followUpWords(o.followUpOn, today)].filter(Boolean).join(", ")})`
        : "";
      lines.push(
        `  Why ${best.name}${stage}: ${best.reasons.map((r) => reasonText(r, role)).join("; ")}`,
      );
    }
    if (t.noTitle > 0) {
      const who = t.noTitle === 1 ? "person here has" : "people here have";
      lines.push(`  ${t.noTitle} ${who} no title on record. Fill them in: rolodex fill`);
    }
  }
  return lines.length > 0 ? `\n${lines.join("\n")}\n` : "";
}

const SHORT_DAY = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/** "Dec 28" for 2026-12-28. */
export const shortDay = (day: string) => SHORT_DAY.format(Date.parse(`${day}T00:00:00Z`));

/** "follow up today", "follow-up due since Dec 28" or "follow up Dec 28". */
export function followUpWords(followUpOn: string | null, today: string): string {
  if (followUpOn === null) return "";
  if (followUpOn === today) return "follow up today";
  return followUpOn < today
    ? `follow-up due since ${shortDay(followUpOn)}`
    : `follow up ${shortDay(followUpOn)}`;
}

/** A person's outreach in a few lines, for `rolodex reach`. */
function outreachLines(name: string, o: Outreach | null, today: string): string {
  if (o === null) {
    return `No outreach recorded for ${name}. Record it with: rolodex reach <who> --stage contacted\n`;
  }
  const lines = [
    `${name}: ${o.stage} since ${o.stageOn}`,
    `  company:   ${o.company ?? "-"}`,
    `  started:   ${o.startedOn}`,
    `  follow up: ${o.followUpOn === null ? "-" : `${o.followUpOn}${o.followUpOn <= today ? " (due)" : ""}`}`,
    "  history:",
    ...o.events.map((e) => `    ${e.on}  ${e.stage}`),
  ];
  return `${lines.join("\n")}\n`;
}

/** An application id, written 12 or #12. */
function applicationId(raw: string | undefined): number {
  const m = /^#?(\d+)$/.exec((raw ?? "").trim());
  if (!m || Number(m[1]) < 1)
    throw new UsageError("an application id is a number, as rolodex applications shows");
  return Number(m[1]);
}

const appText = (a: { company: string; jobTitle: string | null }) =>
  a.jobTitle === null ? a.company : `${a.jobTitle} at ${a.company}`;

function applicationLines(a: Application): string {
  const lines = [
    `#${a.id} ${appText(a)}: ${a.stage} since ${a.stageOn}`,
    `  applied:  ${a.appliedOn} (${a.channel})`,
    "  people:",
    ...(a.people.length === 0
      ? ["    none linked. Add one with: rolodex application <id> --link <who> --as referrer"]
      : a.people.map(
          (p) =>
            `    ${p.part.padEnd(9)} ${p.name} (#${p.id})${p.outreach ? `, outreach: ${p.outreach.stage} since ${p.outreach.stageOn}` : ""}`,
        )),
    "  history:",
    ...a.events.map((e) => `    ${e.on}  ${e.stage}`),
  ];
  return `${lines.join("\n")}\n`;
}

/** Said in text output when no export lists companies, so empty answers make sense. */
const THIN_GUIDANCE =
  "\nNone of your LinkedIn exports list companies: LinkedIn removed them on December 20, 2026.\n" +
  "lost-touch, strength and note work now. To see who to fill in first, run: rolodex fill\n" +
  'Then save what you know with: rolodex role <name> --company "..." --title "..."\n';

const guidance = (db: SqlDatabase) => (isThin(stats(db)) ? THIN_GUIDANCE : "");

/** A `PERSON_EXISTS` error as guidance naming who is already there; other errors as they are. */
function alreadyThere(db: SqlDatabase, e: unknown): unknown {
  if (!(e instanceof PersonExistsError)) return e;
  const there = showById(db, e.contactId);
  return new RolodexError(
    `${there?.name ?? "that person"} is already in your rolodex with that profile link: ` +
      `rolodex show "#${e.contactId}" or rolodex edit "#${e.contactId}"`,
    e.code,
  );
}

/** "Engineer at Acme", or whichever of the two is known. */
const jobText = (j: { title: string | null; company: string | null }) =>
  [j.title, j.company].filter(Boolean).join(" at ");

/** Run the CLI. Returns the exit code: 0 ok, 1 rolodex error, 2 usage error. */
export async function main(argv: string[], io: Io = defaultIo): Promise<number> {
  let db: SqlDatabase | undefined;
  try {
    let parsed: ReturnType<
      typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true; strict: true }>
    >;
    try {
      parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
    } catch (e) {
      throw new UsageError(e instanceof Error ? e.message : "invalid arguments");
    }
    const { values, positionals } = parsed;

    if (values.version) {
      io.stdout(`${pkg.version}\n`);
      return 0;
    }
    const [command, ...args] = positionals;
    if (values.help || command === undefined || command === "help") {
      io.stdout(HELP);
      return 0;
    }
    const allowed = COMMAND_FLAGS[command];
    if (!allowed) throw new UsageError(`unknown command: ${command} (see rolodex --help)`);
    for (const key of Object.keys(values)) {
      if (!GLOBAL_FLAGS.has(key) && !allowed.includes(key)) {
        throw new UsageError(`--${key} does not apply to ${command}`);
      }
    }

    const json = values.json === true;
    const out = (value: unknown, text: () => string) => io.stdout(json ? printJson(value) : text());
    const dbPath = values.db ?? defaultDbPath(io.env);

    switch (command) {
      case "import": {
        if (args.length !== 1) throw new UsageError("usage: rolodex import <zip-or-folder>");
        // Open the export first so usage problems surface before a database is created.
        const src = await openExport(args[0] as string, { exportDate: values["export-date"] });
        db = openDb(dbPath);
        const result = importExport(db, src);
        for (const w of result.warnings) io.stderr(`rolodex: warning: ${w}\n`);
        const thin = json ? "" : guidance(db);
        out(
          { source: src.sourceName, exportDate: src.exportDate, kind: src.kind, ...result },
          () => {
            if (result.status === "duplicate")
              return `${src.sourceName}: already imported, nothing changed\n${thin}`;
            const c = result.counts;
            return (
              `Imported ${src.sourceName} (${src.kind} export, ${src.exportDate})\n` +
              `  contacts:     ${c.contacts} (${c.newContacts} new)\n` +
              `  job records:  ${c.observations}\n` +
              `  interactions: ${c.interactions}\n` +
              `  skipped:      ${c.skippedRows} rows, ${c.skippedNoUrl} without a profile URL${
                c.skippedDeleted > 0 ? `, ${c.skippedDeleted} about people you deleted` : ""
              }\n` +
              thin
            );
          },
        );
        return 0;
      }
      case "who-at": {
        if (args.length === 0) throw new UsageError("usage: rolodex who-at <company>");
        db = openDb(dbPath);
        const rows = whoAt(db, args.join(" "), { includeFormer: values["current-only"] !== true });
        const thin = json || rows.length > 0 ? "" : guidance(db);
        out(rows, () =>
          rows.length === 0
            ? `No one found.\n${thin}`
            : printTable(rows as unknown as Record<string, unknown>[], [
                { key: "name", header: "Name" },
                { key: "title", header: "Title" },
                { key: "company", header: "Company" },
                { key: "status", header: "Status" },
                { key: "lastInteraction", header: "Last contact" },
              ]),
        );
        return 0;
      }
      case "lost-touch": {
        if (args.length > 0) throw new UsageError("lost-touch takes no arguments");
        db = openDb(dbPath);
        const rows = lostTouch(db, {
          minDays: positiveInt(values.days, "days"),
          limit: positiveInt(values.limit, "limit"),
        });
        out(rows, () =>
          rows.length === 0
            ? "No one found.\n"
            : printTable(rows as unknown as Record<string, unknown>[], [
                { key: "name", header: "Name" },
                { key: "company", header: "Company" },
                { key: "interactions", header: "Interactions" },
                { key: "lastInteraction", header: "Last contact" },
                { key: "daysSince", header: "Days" },
              ]),
        );
        return 0;
      }
      case "where": {
        if (args.length > 0) throw new UsageError("where takes no arguments");
        db = openDb(dbPath);
        const res = where(db, { limit: positiveInt(values.limit, "limit") });
        const thin = json || res.companies.length > 0 ? "" : guidance(db);
        out(
          res,
          () =>
            `${printTable(res.companies as unknown as Record<string, unknown>[], [
              { key: "company", header: "Company" },
              { key: "count", header: "People" },
              { key: "topTitles", header: "Top titles" },
            ])}\n${res.unknown} connection(s) with no known company.\n${thin}`,
        );
        return 0;
      }
      case "show": {
        if (args.length === 0) throw new UsageError("usage: rolodex show <name|profile-url>");
        db = openDb(dbPath);
        const query = args.join(" ");
        const res = /^#\d+$/.test(query.trim()) ? onePerson(db, query) : show(db, query);
        out(res, () => {
          if (Array.isArray(res)) {
            if (res.length === 0) return "No match.\n";
            return `${res.length} matches; narrow the search or use a profile URL:\n${printTable(
              res as unknown as Record<string, unknown>[],
              [
                { key: "name", header: "Name" },
                { key: "company", header: "Company" },
                { key: "profileUrl", header: "Profile" },
              ],
            )}`;
          }
          const lines = [
            res.name,
            `  profile:      ${res.profileUrl ?? "-"}`,
            `  email:        ${res.email ?? "-"}`,
            `  connected:    ${res.isConnection ? (res.connectedOn ?? "yes") : "no"}`,
            ...(res.addedAt ? [`  added:        ${res.addedAt.slice(0, 10)} (by you)`] : []),
            ...(res.howKnown ? [`  how known:    ${res.howKnown}`] : []),
            `  current:      ${res.current ? jobText(res.current) : "-"}${res.role ? " (you)" : ""}`,
            `  interactions: ${res.interactions.total}${
              res.interactions.total
                ? ` (${Object.entries(res.interactions.byKind)
                    .map(([k, n]) => `${k} ${n}`)
                    .join(", ")}; ${res.interactions.first} to ${res.interactions.last})`
                : ""
            }`,
          ];
          if (res.strength !== null) lines.push(`  strength:     ${res.strength} of 5`);
          if (res.note !== null) {
            lines.push(`  note:         ${res.note.replaceAll("\n", `\n${" ".repeat(16)}`)}`);
          }
          if (res.nameByYou) lines.push("  name:         fixed by you; imports keep it");
          let text = `${lines.join("\n")}\n`;
          if (res.history.length > 0) {
            text += `\nJob history (yours first, then newest first):\n${printTable(
              res.history.map((h) => ({
                ...h,
                observedOn: h.byYou ? `${h.observedOn} (you)` : h.observedOn,
              })),
              [
                { key: "observedOn", header: "Seen" },
                { key: "company", header: "Company" },
                { key: "title", header: "Title" },
              ],
            )}`;
          }
          return text;
        });
        return 0;
      }
      case "data": {
        if (args.length > 0) throw new UsageError("data takes no arguments");
        db = openDb(dbPath);
        const s = dataSummary(db, localDay(new Date()));
        db.close();
        db = undefined;
        // After closing, so the size is what stays on disk; a missing -wal counts as 0.
        const bytesOnDisk = fileSize(dbPath) + fileSize(`${dbPath}-wal`);
        const folder = dirname(dbPath);
        let opened: boolean | undefined;
        if (values.open) opened = (await io.openFolder?.(folder)) ?? false;
        out(
          { path: dbPath, bytesOnDisk, ...s, ...(opened === undefined ? {} : { opened }) },
          () => {
            const lines = [
              "Your rolodex data",
              `  file:        ${dbPath} (${formatBytes(bytesOnDisk)})`,
              `  people:      ${s.contacts} (${s.connections} connections, ${s.addedByYou} you added)`,
              `  notes:       ${s.notes} notes and ${s.strengths} strengths`,
              `  companies:   ${s.roles} you entered`,
              `  targets:     ${s.targets}`,
              `  outreach:    ${s.outreach} people`,
              `  applications: ${s.applications}`,
              `  deletions:   ${s.deletedPeople} remembered`,
              `  imports:     ${s.imports}${s.latestExport ? ` (latest export ${s.latestExport})` : ""}`,
              `  last backup: ${s.lastBackupAt ? localDay(new Date(s.lastBackupAt)) : "never"}`,
              "Back up your notes with: rolodex backup <file.json>. Anyone who has the file can read it.",
              "The rolodex web app keeps its own data in your browser, apart from this file. Move notes between",
              "them with a notes file: rolodex backup here and Restore notes there, or Download my notes there",
              "and rolodex restore here.",
              "To delete everything, remove this file and its -wal and -shm files. Rolodex keeps no other copy.",
            ];
            if (opened === true) lines.push(`Opened ${folder}.`);
            if (opened === false) lines.push(`Couldn't open the folder. It is ${folder}.`);
            return `${lines.join("\n")}\n`;
          },
        );
        return 0;
      }
      case "stats": {
        if (args.length > 0) throw new UsageError("stats takes no arguments");
        db = openDb(dbPath);
        const s = stats(db);
        out(s, () => {
          let text =
            `contacts:             ${s.contacts}\n` +
            `connections:          ${s.connections}\n` +
            `with current company: ${s.withCurrentCompany}\n` +
            `added by you:         ${s.addedByYou}\n` +
            `deleted by you:       ${s.deletedPeople}\n` +
            `own profile known:    ${s.selfUrlSet ? "yes" : "no"}\n`;
          if (s.imports.length > 0) {
            text += `\nImports (newest first):\n${printTable(
              s.imports.map((i) => ({
                ...i,
                contacts: i.counts.contacts,
                interactions: i.counts.interactions,
              })),
              [
                { key: "exportDate", header: "Export date" },
                { key: "kind", header: "Kind" },
                { key: "contacts", header: "Contacts" },
                { key: "interactions", header: "Interactions" },
                { key: "importedAt", header: "Imported at" },
              ],
            )}`;
          }
          return text;
        });
        return 0;
      }
      case "note": {
        const clear = values.clear === true;
        if (args.length === 0 || clear === (values.text !== undefined)) {
          throw new UsageError('usage: rolodex note <name|profile-url> --text "..." | --clear');
        }
        db = openDb(dbPath);
        const who = onePerson(db, args.join(" "));
        const saved = setNote(db, who.id, { note: clear ? null : values.text });
        out(
          {
            id: who.id,
            name: who.name,
            strength: saved?.strength ?? null,
            note: saved?.note ?? null,
          },
          () => `${saved?.note ? "Saved" : "Cleared"} the note for ${who.name}.\n`,
        );
        return 0;
      }
      case "strength": {
        const value = args.at(-1) ?? "";
        if (args.length < 2 || !/^(?:[1-5]|clear)$/.test(value)) {
          throw new UsageError("usage: rolodex strength <name|profile-url> <1-5|clear>");
        }
        db = openDb(dbPath);
        const who = onePerson(db, args.slice(0, -1).join(" "));
        const strength = value === "clear" ? null : Number(value);
        const saved = setNote(db, who.id, { strength });
        out({ id: who.id, name: who.name, strength, note: saved?.note ?? null }, () =>
          strength === null
            ? `Cleared the strength for ${who.name}.\n`
            : `Set ${who.name} to ${strength} of 5.\n`,
        );
        return 0;
      }
      case "role": {
        const clear = values.clear === true;
        const given = values.company !== undefined || values.title !== undefined;
        if (args.length === 0 || clear === given) {
          throw new UsageError(
            'usage: rolodex role <name|profile-url> [--company "..."] [--title "..."] | --clear',
          );
        }
        db = openDb(dbPath);
        const who = onePerson(db, args.join(" "));
        const saved = setRole(
          db,
          who.id,
          clear ? { company: null, title: null } : { company: values.company, title: values.title },
        );
        const company = saved?.company ?? null;
        const title = saved?.title ?? null;
        out({ id: who.id, name: who.name, company, title }, () =>
          saved
            ? `Set ${who.name} to ${jobText({ title, company })}.\n`
            : `Cleared the role for ${who.name}.\n`,
        );
        return 0;
      }
      case "fill": {
        if (args.length > 0) throw new UsageError("fill takes no arguments");
        db = openDb(dbPath);
        const res = fillInList(db, { limit: positiveInt(values.limit, "limit") });
        out(res, () => {
          const summary = `${res.filled} filled in; ${res.total} connection(s) still have no company.\n`;
          if (res.people.length === 0) return `No one to fill in.\n${summary}`;
          return (
            `${printTable(
              res.people.map((p) => ({ ...p, strength: strengthText(p) })),
              [
                { key: "name", header: "Name" },
                { key: "strength", header: "Strength" },
                { key: "lastInteraction", header: "Last contact" },
                { key: "profileUrl", header: "Profile" },
              ],
            )}\n${summary}` +
            'Save what you know with: rolodex role <name> --company "..." --title "..."\n'
          );
        });
        return 0;
      }
      case "search-role": {
        const clear = values.clear === true;
        if (clear && args.length > 0) {
          throw new UsageError('usage: rolodex search-role ["<role>" | --clear]');
        }
        db = openDb(dbPath);
        const role =
          clear || args.length > 0
            ? setSearchRole(db, clear ? "" : args.join(" "))
            : getSearchRole(db);
        out({ role }, () => {
          if (role === null) {
            return clear
              ? "Cleared the role you're after. Targets are ranked by how well you know people.\n"
              : 'No role set. Set one with: rolodex search-role "Product Manager"\n';
          }
          return `${args.length > 0 ? "Set the" : "The"} role you're after: ${role}\n`;
        });
        return 0;
      }
      case "target": {
        const [action, ...rest] = args;
        const company = rest.join(" ");
        if (values.role !== undefined && action !== "add" && action !== "role") {
          throw new UsageError("--role applies to target add and target role");
        }
        if (values.clear === true && action !== "role") {
          throw new UsageError("--clear applies to target role");
        }
        if (action === "role") {
          const clear = values.clear === true;
          if (rest.length === 0 || (clear && values.role !== undefined)) {
            throw new UsageError('usage: rolodex target role <company> [--role "..." | --clear]');
          }
          db = openDb(dbPath);
          const found = findTarget(db, company);
          if (!found) throw new RolodexError("that company is not a target", "TARGET_NOT_FOUND");
          const changing = clear || values.role !== undefined;
          const target = changing
            ? setTargetRole(db, found.id, clear ? "" : (values.role as string))
            : found;
          const search = getSearchRole(db);
          out({ target, searchRole: search }, () => {
            if (target.role !== null) return `${target.name}: ranked for ${target.role}.\n`;
            return search === null
              ? `${target.name}: no role set here or for your search.\n`
              : `${target.name}: ranked for ${search} (your search).\n`;
          });
          return 0;
        }
        if (action === "list" && rest.length === 0) {
          db = openDb(dbPath);
          const today = localDay(new Date());
          const rows = listTargets(db, { today });
          const thin = json || rows.some((t) => t.paths.length > 0) ? "" : guidance(db);
          out(rows, () => {
            if (rows.length === 0)
              return `No targets yet. Add one with: rolodex target add <company>\n${thin}`;
            const noRole = rows.every((t) => t.rankedFor === null)
              ? '\nTo rank by the job you want too, run: rolodex search-role "<role>"\n'
              : "";
            return `${printTable(
              rows.map((t) => {
                const best = t.paths[0];
                return {
                  target: t.name,
                  best: best?.name ?? "No one yet",
                  company: best?.company,
                  status: best?.status,
                  strength: best && strengthText(best),
                  people: t.paths.length,
                };
              }),
              [
                { key: "target", header: "Target" },
                { key: "best", header: "Best path" },
                { key: "company", header: "Company" },
                { key: "status", header: "Status" },
                { key: "strength", header: "Strength" },
                { key: "people", header: "People" },
              ],
            )}${whyLines(rows, today)}${noRole}${thin}`;
          });
          return 0;
        }
        if ((action !== "add" && action !== "remove") || rest.length === 0) {
          throw new UsageError(
            'usage: rolodex target add|remove <company> [--role "..."], target role <company>, or target list',
          );
        }
        db = openDb(dbPath);
        if (action === "add") {
          const res = addTarget(db, company, new Date(), { role: values.role });
          const ranked =
            values.role === undefined
              ? ""
              : res.target.role === null
                ? " It uses the role for your search."
                : ` Ranked for ${res.target.role}.`;
          out(res, () =>
            res.added
              ? `Added ${res.target.name}.${ranked}\n`
              : `${res.target.name} is already a target.${ranked}\n`,
          );
          return 0;
        }
        const target = findTarget(db, company);
        if (!target) throw new RolodexError("that company is not a target");
        removeTarget(db, target.id);
        out({ target, removed: true }, () => `Removed ${target.name}.\n`);
        return 0;
      }
      case "backup": {
        const [file] = args;
        if (!file || args.length > 1) throw new UsageError("usage: rolodex backup <file.json>");
        db = openDb(dbPath);
        const backup = createBackup(db);
        writeBackupFile(file, printJson(backup));
        recordBackup(db);
        const people = backup.notes.length;
        const roles = backup.roles.length;
        const targets = backup.targets.length;
        const added = backup.people.length;
        const deleted = backup.deleted.length;
        const outreach = backup.outreach.length;
        out(
          { file, people, roles, targets, added, deleted, outreach },
          () =>
            `Saved notes for ${people} people, roles for ${roles} people, ${targets} target(s), ` +
            `outreach with ${outreach} people, ${added} people you added and ${deleted} deletion(s) to ${file}.\n` +
            "Anyone who has this file can read it.\n",
        );
        return 0;
      }
      case "restore": {
        const [file] = args;
        if (!file || args.length > 1) throw new UsageError("usage: rolodex restore <file.json>");
        const text = readBackupFile(file);
        db = openDb(dbPath);
        const res = restoreBackup(db, text);
        out(res, () => {
          const lines = [
            "Restored:",
            `  people:        ${res.restored} (${res.kept} kept as they were, already as new)`,
            `  roles:         ${res.rolesRestored} (${res.rolesKept} kept as they were, already as new)`,
            `  targets added: ${res.targetsAdded}`,
            `  people added:  ${res.peopleAdded}`,
            `  names:         ${res.namesRestored}`,
            `  deleted:       ${res.peopleDeleted} (deleted in the file)`,
            `  outreach:      ${res.outreachRestored} (${res.outreachKept} kept as they were, already as new)`,
            `  pitch:         ${res.pitchRestored ? "restored" : "kept as it was"}`,
            `  applications:  ${res.applicationsRestored} (${res.applicationsKept} kept as they were, already as new)`,
            `  skips:         ${res.reconnectSkipsRestored} (people skipped on the reconnect list)`,
          ];
          if (res.notFound.length > 0) {
            lines.push(
              `  not found:     ${res.notFound.length}; import the export that has them, then restore again:`,
              ...res.notFound.map((k) => `    ${k}`),
            );
          }
          return `${lines.join("\n")}\n`;
        });
        return 0;
      }
      case "add": {
        const named = values.first !== undefined || values.last !== undefined;
        if (args.length > 0 === named) {
          throw new UsageError(
            'usage: rolodex add <first> <last> | --first "..." --last "..." [--company "..."] [--title "..."] [--url <profile-url>] [--how "..."]',
          );
        }
        // The last word is the last name and a one-word name is a first name, unless
        // --first and --last say otherwise ("Zoë" "van Ñandú").
        const first = named
          ? (values.first ?? "")
          : args.length === 1
            ? (args[0] as string)
            : args.slice(0, -1).join(" ");
        const last = named ? (values.last ?? "") : args.length === 1 ? "" : (args.at(-1) as string);
        db = openDb(dbPath);
        let id: number;
        try {
          id = addPerson(db, {
            first,
            last,
            profileUrl: values.url,
            howKnown: values.how,
            company: values.company,
            title: values.title,
          });
        } catch (e) {
          throw alreadyThere(db, e);
        }
        const who = showById(db, id) as ContactDetail;
        const linkDeleted = values.url !== undefined && isDeletedLink(db, values.url);
        out({ added: true, id, name: who.name, ...(linkDeleted && { linkDeleted }) }, () =>
          linkDeleted
            ? `Added ${who.name} (#${id}).\n` +
              "You deleted this person earlier, so imports still skip their LinkedIn record.\n" +
              `To let it back in: rolodex undelete ${who.profileUrl}\n`
            : `Added ${who.name} (#${id}).\n`,
        );
        return 0;
      }
      case "edit": {
        const given = ["first", "last", "url", "how"].filter(
          (k) => values[k as keyof typeof values] !== undefined,
        );
        if (args.length === 0 || given.length === 0) {
          throw new UsageError(
            'usage: rolodex edit <who> [--first "..."] [--last "..."] [--url <profile-url>] [--how "..."]',
          );
        }
        db = openDb(dbPath);
        const who = onePerson(db, args.join(" "));
        try {
          editPerson(db, who.id, {
            first: values.first,
            last: values.last,
            profileUrl: values.url,
            howKnown: values.how,
          });
        } catch (e) {
          throw alreadyThere(db, e);
        }
        const now = showById(db, who.id) as ContactDetail;
        out(
          { id: now.id, name: now.name, profileUrl: now.profileUrl, howKnown: now.howKnown },
          () => `Saved ${now.name}.\n`,
        );
        return 0;
      }
      case "delete": {
        if (args.length === 0) throw new UsageError("usage: rolodex delete <who> [--yes]");
        db = openDb(dbPath);
        const who = onePerson(db, args.join(" "));
        if (values.yes !== true) {
          const what = {
            id: who.id,
            name: who.name,
            note: who.note !== null,
            strength: who.strength !== null,
            interactions: who.interactions.total,
            history: who.history.length,
          };
          out({ deleted: false, ...what }, () =>
            [
              `This deletes ${who.name} (#${who.id}) and everything rolodex holds about them:`,
              `  note:         ${what.note ? "yes" : "none"}`,
              `  strength:     ${what.strength ? "yes" : "none"}`,
              `  interactions: ${what.interactions}`,
              `  job history:  ${what.history}`,
              "Later imports will skip them.",
              "Nothing was changed. Add --yes to delete.",
              "",
            ].join("\n"),
          );
          return 0;
        }
        const { name } = deletePerson(db, who.id);
        out(
          { deleted: true, id: who.id, name },
          () => `Deleted ${name}. Rolodex will skip them in future imports.\n`,
        );
        return 0;
      }
      case "undelete": {
        if (args.length !== 1) throw new UsageError("usage: rolodex undelete <profile-url>");
        db = openDb(dbPath);
        const lifted = undeletePerson(db, args[0] as string);
        out({ undeleted: lifted }, () =>
          lifted
            ? "Done. The next import that lists them brings them back.\n"
            : "No deleted person has that profile link. Nothing was changed.\n",
        );
        return 0;
      }
      case "merge": {
        const notSame = values["not-same"] === true;
        const yes = values.yes === true;
        if (args.length === 0) {
          if (notSame || yes) throw new UsageError("usage: rolodex merge <id> <id> --yes");
          db = openDb(dbPath);
          const list = mergeSuggestions(db);
          out(list, () =>
            list.length === 0
              ? "No one looks like a duplicate.\n"
              : `${printTable(
                  list.map((s) => ({
                    person: `#${s.person.id} ${s.person.name}`,
                    other: `#${s.other.id} ${s.other.name}`,
                    reason: s.reason === "same-profile" ? "same profile link" : "same name",
                  })),
                  [
                    { key: "person", header: "Added by you" },
                    { key: "other", header: "Maybe the same as" },
                    { key: "reason", header: "Why" },
                  ],
                )}\nSee what a merge would do: rolodex merge <id> <id>\n`,
          );
          return 0;
        }
        const ids = args.map((a) => a.replace(/^#/, ""));
        if (ids.length !== 2 || !ids.every((a) => /^\d+$/.test(a)) || (notSame && yes)) {
          throw new UsageError("usage: rolodex merge <id> <id> [--yes | --not-same]");
        }
        const [a, b] = ids.map(Number) as [number, number];
        db = openDb(dbPath);
        if (notSame) {
          dismissMerge(db, a, b);
          out(
            { dismissed: true, ids: [a, b] },
            () => "Noted: they are different people. Rolodex won't suggest them again.\n",
          );
          return 0;
        }
        const preview = previewMerge(db, a, b);
        if (!yes) {
          out({ merged: false, ...preview }, () => {
            const moves = Object.entries(preview.moves).map(([t, n]) => `${t} ${n}`);
            return (
              `Merging keeps ${preview.kept.name} (#${preview.kept.id}) and removes ` +
              `${preview.removed.name} (#${preview.removed.id}).\n` +
              "Notes are joined, the newer strength and role are kept, and everything else moves over" +
              `${moves.length > 0 ? ` (${moves.join(", ")})` : ""}.\n` +
              "Nothing was changed. Add --yes to merge, or --not-same if they are different people.\n"
            );
          });
          return 0;
        }
        const res = mergePeople(db, a, b);
        out(
          { merged: true, ...res, removedId: preview.removed.id },
          () => `Merged into ${res.name} (#${res.keptId}).\n`,
        );
        return 0;
      }
      case "reach": {
        const clear = values.clear === true;
        const followUp = values["follow-up"];
        const noFollowUp = values["no-follow-up"] === true;
        const changing =
          values.stage !== undefined ||
          values.on !== undefined ||
          values.company !== undefined ||
          followUp !== undefined ||
          noFollowUp;
        const usage =
          'usage: rolodex reach <who> [--stage S] [--on YYYY-MM-DD] [--company "..."] [--follow-up YYYY-MM-DD | --no-follow-up] | --clear';
        if (args.length === 0 || (clear && changing)) throw new UsageError(usage);
        if (followUp !== undefined && noFollowUp) {
          throw new UsageError("use --follow-up or --no-follow-up, not both");
        }
        if (values.on !== undefined && values.stage === undefined) {
          throw new UsageError("--on goes with --stage: the day the stage was reached");
        }
        db = openDb(dbPath);
        const who = onePerson(db, args.join(" "));
        const today = localDay(new Date());
        if (clear) {
          const cleared = clearOutreach(db, who.id);
          out({ id: who.id, name: who.name, cleared }, () =>
            cleared
              ? `Stopped tracking outreach with ${who.name}.\n`
              : `No outreach recorded for ${who.name}. Nothing was changed.\n`,
          );
          return 0;
        }
        const o = changing
          ? setOutreach(
              db,
              who.id,
              {
                stage: values.stage,
                on: values.on,
                company: values.company,
                followUpOn: noFollowUp ? null : followUp,
              },
              new Date(),
              today,
            )
          : getOutreach(db, who.id);
        out({ id: who.id, name: who.name, outreach: o }, () => outreachLines(who.name, o, today));
        return 0;
      }
      case "outreach": {
        if (args.length > 0) throw new UsageError("outreach takes no arguments");
        db = openDb(dbPath);
        const today = localDay(new Date());
        const res = listOutreach(db, {
          today,
          dueOnly: values.due === true,
          limit: positiveInt(values.limit, "limit"),
        });
        out({ today, ...res }, () => {
          const due = `${res.due} follow-up${res.due === 1 ? "" : "s"} due today.\n`;
          if (res.people.length === 0) {
            return res.total === 0
              ? "No outreach yet. Record it with: rolodex reach <who> --stage contacted\n"
              : `No one to follow up with today.\n`;
          }
          return `${printTable(
            res.people.map((p) => ({
              ...p,
              followUp: p.followUpOn === null ? "" : `${p.followUpOn}${p.due ? " (due)" : ""}`,
            })),
            [
              { key: "name", header: "Name" },
              { key: "company", header: "Company" },
              { key: "stage", header: "Stage" },
              { key: "stageOn", header: "Since" },
              { key: "followUp", header: "Follow up" },
            ],
          )}\n${due}`;
        });
        return 0;
      }
      case "reconnect": {
        const sub = args[0];
        if (sub === "skip" || sub === "unskip") {
          if (args.length < 2 || values.limit !== undefined) {
            throw new UsageError(`usage: rolodex reconnect ${sub} <who>`);
          }
          db = openDb(dbPath);
          const who = onePerson(db, args.slice(1).join(" "));
          if (sub === "skip") {
            const s = skipReconnect(db, who.id, localDay(new Date()));
            out(
              { id: who.id, name: who.name, ...s },
              () => `Skipped ${who.name} for this week. They can show again on ${s.untilDay}.\n`,
            );
          } else {
            const undone = unskipReconnect(db, who.id);
            out({ id: who.id, name: who.name, unskipped: undone }, () =>
              undone
                ? `${who.name} can show on the reconnect list again.\n`
                : `${who.name} wasn't skipped.\n`,
            );
          }
          return 0;
        }
        if (args.length > 0) {
          throw new UsageError("usage: rolodex reconnect [--limit N] | skip <who> | unskip <who>");
        }
        db = openDb(dbPath);
        const res = reconnectList(db, {
          today: localDay(new Date()),
          limit: positiveInt(values.limit, "limit"),
        });
        out(res, () => {
          const tail = [
            res.skipped > 0 ? `${res.skipped} skipped this week.\n` : "",
            res.more > 0 ? `${res.more} more: rolodex reconnect --limit ${MAX_RECONNECT}\n` : "",
          ].join("");
          if (res.people.length === 0) return `No one to reconnect with this week.\n${tail}`;
          const table = printTable(
            res.people.map((p) => ({
              ...p,
              since: p.daysSince === null ? "never" : `${p.daysSince} days`,
              strengthText: strengthText(p),
            })),
            [
              { key: "name", header: "Name" },
              { key: "company", header: "Company" },
              { key: "since", header: "Last contact" },
              { key: "strengthText", header: "Strength" },
            ],
          );
          const why = res.people
            .map(
              (p) =>
                `  ${p.name}: ${p.reasons.map((r) => reconnectReasonText(r, p.daysSince)).join("; ")}\n`,
            )
            .join("");
          return `${table}\nWhy:\n${why}${tail}`;
        });
        return 0;
      }
      case "apply": {
        if (args.length === 0) {
          throw new UsageError(
            'usage: rolodex apply <company...> [--title "..."] [--on YYYY-MM-DD] [--via C] [--referrer <who>] [--recruiter <who>] [--contact <who>]',
          );
        }
        db = openDb(dbPath);
        const conn = db;
        const people = (["referrer", "recruiter", "contact"] as const).flatMap((part) =>
          (values[part] ?? []).map((who) => ({ contactId: onePerson(conn, who).id, part })),
        );
        const today = localDay(new Date());
        const a = addApplication(
          db,
          {
            company: args.join(" "),
            jobTitle: values.title,
            appliedOn: values.on,
            channel: values.via,
            people,
          },
          new Date(),
          today,
        );
        out({ application: a }, () => `Recorded:\n${applicationLines(a)}`);
        return 0;
      }
      case "application": {
        const usage =
          'usage: rolodex application <id> [--stage S] [--on YYYY-MM-DD] [--via C] [--title "..."] [--link <who> --as part] [--unlink <who>] | --remove [--yes]';
        if (args.length !== 1) throw new UsageError(usage);
        const id = applicationId(args[0]);
        const changing =
          values.stage !== undefined ||
          values.on !== undefined ||
          values.via !== undefined ||
          values.title !== undefined ||
          values.link !== undefined ||
          values.as !== undefined ||
          values.unlink !== undefined;
        if (values.remove === true && changing) throw new UsageError(usage);
        if (values.yes === true && values.remove !== true) {
          throw new UsageError("--yes goes with --remove");
        }
        if (values.on !== undefined && values.stage === undefined) {
          throw new UsageError("--on goes with --stage: the day the stage was reached");
        }
        if ((values.link === undefined) !== (values.as === undefined)) {
          throw new UsageError(
            "--link and --as go together: --link <who> --as referrer|recruiter|contact",
          );
        }
        db = openDb(dbPath);
        const found = getApplication(db, id);
        if (!found) throw new RolodexError("no application has that id", "NO_APPLICATION");
        if (values.remove === true) {
          if (values.yes !== true) {
            out({ removed: false, application: found }, () =>
              [
                `This removes application #${found.id} (${appText(found)}), its ${found.events.length} stage changes and ${found.people.length} linked people.`,
                "The people stay in rolodex.",
                "Nothing was changed. Add --yes to remove it.",
                "",
              ].join("\n"),
            );
            return 0;
          }
          removeApplication(db, id);
          out({ removed: true, id }, () => `Removed application #${id}.\n`);
          return 0;
        }
        const today = localDay(new Date());
        let a = found;
        if (values.stage !== undefined || values.via !== undefined || values.title !== undefined) {
          a = setApplication(
            db,
            id,
            { stage: values.stage, on: values.on, channel: values.via, jobTitle: values.title },
            new Date(),
            today,
          );
        }
        if (values.link !== undefined) {
          a = linkPerson(db, id, onePerson(db, values.link).id, values.as as string);
        }
        if (values.unlink !== undefined) {
          a = unlinkPerson(db, id, onePerson(db, values.unlink).id);
        }
        out({ application: a }, () => applicationLines(a));
        return 0;
      }
      case "applications": {
        if (args.length > 0) throw new UsageError("applications takes no arguments");
        db = openDb(dbPath);
        if (values.report === true) {
          const report = applicationReport(db);
          out({ report }, () => {
            if (report.length === 0) {
              return 'No applications yet. Record one with: rolodex apply <company> --title "..."\n';
            }
            const of = (n: number, total: number) => `${n} of ${total}`;
            return `${printTable(
              report.map((r) => ({
                channel: r.channel,
                applications: String(r.applications),
                screening: of(r.screening, r.applications),
                interview: of(r.interview, r.applications),
                offer: of(r.offer, r.applications),
              })),
              [
                { key: "channel", header: "How you applied" },
                { key: "applications", header: "Applications" },
                { key: "screening", header: "Reached screening" },
                { key: "interview", header: "Reached interview" },
                { key: "offer", header: "Offer" },
              ],
            )}\nCounts what each application reached at any point, so an interview counts even if it ended in a rejection.\n`;
          });
          return 0;
        }
        const res = listApplications(db, {
          open: values.open === true,
          limit: positiveInt(values.limit, "limit"),
        });
        out(res, () => {
          if (res.applications.length === 0) {
            return res.total === 0
              ? 'No applications yet. Record one with: rolodex apply <company> --title "..."\n'
              : "No open applications.\n";
          }
          const table = printTable(
            res.applications.map((a) => ({ ...a, id: `#${a.id}`, jobTitle: a.jobTitle ?? "" })),
            [
              { key: "id", header: "Id" },
              { key: "company", header: "Company" },
              { key: "jobTitle", header: "Job" },
              { key: "channel", header: "How" },
              { key: "stage", header: "Stage" },
              { key: "stageOn", header: "Since" },
            ],
          );
          const people = res.applications
            .filter((a) => a.people.length > 0)
            .map((a) => `#${a.id}: ${a.people.map((p) => `${p.name} (${p.part})`).join(", ")}`);
          return `${table}\n${people.length > 0 ? `People:\n${people.join("\n")}\n\n` : ""}${res.open} open of ${res.total}.\n`;
        });
        return 0;
      }
      case "pitch": {
        const clear = values.clear === true;
        if (clear && args.length > 0)
          throw new UsageError('usage: rolodex pitch ["..." | --clear]');
        db = openDb(dbPath);
        const pitch =
          clear || args.length > 0 ? setPitch(db, clear ? "" : args.join(" ")) : getPitch(db);
        out({ pitch }, () => {
          if (pitch === null) {
            return clear
              ? "Cleared your pitch.\n"
              : 'No pitch yet. Drafts use one or two sentences about you: rolodex pitch "..."\n';
          }
          return `${args.length > 0 ? "Saved your pitch" : "Your pitch"}: ${pitch}\n`;
        });
        return 0;
      }
      case "draft": {
        if (args.length === 0) throw new UsageError("usage: rolodex draft <who>");
        db = openDb(dbPath);
        const who = onePerson(db, args.join(" "));
        const d = draftMessage(db, who.id);
        if (!d) throw new RolodexError("no one has that id");
        out({ id: who.id, name: who.name, ...d }, () => {
          const hints: Record<(typeof d.missing)[number], string> = {
            pitch: 'Add your pitch: rolodex pitch "..."',
            role: 'Add the role you\'re after: rolodex search-role "..."',
            company: `Add their company: rolodex reach "#${who.id}" --company "..."`,
          };
          const missing = d.missing.map((m) => hints[m]);
          return (
            `${d.message}\n` +
            (missing.length > 0 ? `\n${missing.join("\n")}\n` : "") +
            "\nRolodex doesn't send it or keep it: copy it into your own message.\n"
          );
        });
        return 0;
      }
      case "export-person": {
        // A last word ending in .json is the file; without one, the record goes to stdout.
        const file = args.length > 1 && /\.json$/i.test(args.at(-1) as string) ? args.at(-1) : null;
        const who = file ? args.slice(0, -1) : args;
        if (who.length === 0)
          throw new UsageError("usage: rolodex export-person <who> [file.json]");
        db = openDb(dbPath);
        const person = onePerson(db, who.join(" "));
        const record = personRecord(db, person.id);
        if (!file) {
          io.stdout(printJson(record));
          return 0;
        }
        writeBackupFile(file, printJson(record));
        out(
          { file, id: person.id, name: person.name },
          () =>
            `Saved everything rolodex holds about ${person.name} to ${file}.\n` +
            "Anyone who has this file can read it.\n",
        );
        return 0;
      }
      case "everyone": {
        if (values.csv) {
          // Everyone, whatever the filter: paging and filtering don't apply to the file.
          for (const f of ["filter", "limit", "offset"] as const) {
            if (values[f] !== undefined) throw new UsageError(`--${f} does not apply to --csv`);
          }
          const [file, ...extra] = args;
          if (extra.length > 0 || (file !== undefined && !/\.csv$/i.test(file))) {
            throw new UsageError("usage: rolodex everyone --csv [file.csv] [--yes]");
          }
          db = openDb(dbPath);
          const { text, count } = everyoneCsv(db);
          if (file === undefined) {
            if (json) throw new UsageError("--json does not apply to --csv without a file");
            io.stdout(text);
            return 0;
          }
          writeBackupFile(file, text, values.yes === true);
          out(
            { file, count },
            () =>
              `Saved ${count} ${count === 1 ? "person" : "people"} to ${file}.\n` +
              "It includes email addresses where rolodex has them. Anyone who has this file can read it.\n",
          );
          return 0;
        }
        if (args.length > 0) throw new UsageError("everyone takes no arguments; use --filter");
        if (values.yes) throw new UsageError("--yes applies only to --csv with a file");
        const offset = values.offset === undefined ? 0 : wholeNumber(values.offset, "offset");
        const limit = positiveInt(values.limit, "limit");
        if (limit !== undefined && limit > 200) throw new UsageError("--limit can be at most 200");
        db = openDb(dbPath);
        const res = everyone(db, { filter: values.filter, offset, limit });
        out(res, () => {
          if (res.people.length === 0 && res.offset > 0 && res.total > 0) {
            return `Showing none of ${res.total.toLocaleString("en-US")}: --offset is past the end.\n`;
          }
          if (res.total === 0) {
            return values.filter ? "No one's name or company has that in it.\n" : "No one yet.\n";
          }
          const n = (v: number) => v.toLocaleString("en-US");
          const showing = `Showing ${n(res.offset + 1)} to ${n(res.offset + res.people.length)} of ${n(res.total)}.`;
          const next =
            res.offset + res.people.length < res.total
              ? ` Next: --offset ${res.offset + res.people.length}`
              : "";
          return `${printTable(res.people as unknown as Record<string, unknown>[], [
            { key: "name", header: "Name" },
            { key: "company", header: "Company" },
            { key: "title", header: "Title" },
            { key: "lastInTouch", header: "Last in touch" },
          ])}\n${showing}${next}\n`;
        });
        return 0;
      }
      case "mcp": {
        if (args.length > 0) throw new UsageError("mcp takes no arguments");
        if (json) throw new UsageError("--json does not apply to mcp");
        // Loaded here so the other commands don't pay for it at startup.
        const { setUp } = await import("../mcp/setup");
        const { serve } = await import("../mcp/stdio");
        const ctx = await setUp(
          {
            ROLODEX_DB: dbPath,
            ROLODEX_ALLOW_CHANGES: values["allow-changes"] ? "true" : undefined,
          },
          openDb,
        );
        db = ctx.db ?? undefined;
        await serve(ctx);
        return 0;
      }
      default:
        throw new UsageError(`unknown command: ${command}`);
    }
  } catch (e) {
    if (e instanceof UsageError) {
      io.stderr(`rolodex: ${e.message}\n`);
      return 2;
    }
    if (e instanceof RolodexError) {
      io.stderr(`rolodex: ${e.message}\n`);
      return 1;
    }
    io.stderr("rolodex: unexpected error (set ROLODEX_DEBUG=1 for details)\n");
    if (io.env.ROLODEX_DEBUG === "1" && e instanceof Error && e.stack) io.stderr(`${e.stack}\n`);
    return 1;
  } finally {
    db?.close();
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
