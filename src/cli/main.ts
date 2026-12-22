#!/usr/bin/env bun
import { parseArgs } from "node:util";
import pkg from "../../package.json" with { type: "json" };
import {
  addTarget,
  type ContactDetail,
  createBackup,
  defaultDbPath,
  fillInList,
  findTarget,
  importExport,
  isThin,
  listTargets,
  lostTouch,
  openDb,
  openExport,
  RolodexError,
  readBackupFile,
  removeTarget,
  restoreBackup,
  type SqlDatabase,
  setNote,
  setRole,
  show,
  stats,
  UsageError,
  where,
  whoAt,
  writeBackupFile,
} from "../core/bun";
import { printJson, printTable } from "./format";

export interface Io {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  env: Record<string, string | undefined>;
}

const defaultIo: Io = {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  env: process.env,
};

const HELP = `rolodex ${pkg.version}: your LinkedIn network, offline

Usage:
  rolodex import <zip-or-folder> [--export-date YYYY-MM-DD]
  rolodex who-at <company...> [--current-only]
  rolodex lost-touch [--days N] [--limit N]
  rolodex where [--limit N]
  rolodex show <name|profile-url>
  rolodex stats
  rolodex note <name|profile-url> --text "..." | --clear
  rolodex strength <name|profile-url> <1-5|clear>
  rolodex role <name|profile-url> [--company "..."] [--title "..."] | --clear
  rolodex fill [--limit N]
  rolodex target add|remove <company...>
  rolodex target list
  rolodex backup <file.json>
  rolodex restore <file.json>
  rolodex mcp [--allow-changes]

Global options:
  --db <path>   Database file (default: $ROLODEX_DB, $XDG_DATA_HOME/rolodex/rolodex.db
                or ~/.local/share/rolodex/rolodex.db)
  --json        Print JSON instead of a table
  -h, --help    Show this help
  -v, --version Show the version

Since December 20, 2026, LinkedIn exports list no company or title. "rolodex fill"
lists the people worth filling in first; "rolodex role" saves what you know, and no
import ever changes it.

A backup holds your notes, roles, strengths and targets, which no LinkedIn export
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
} as const;

/** Which command-specific flags each command accepts. */
const COMMAND_FLAGS: Record<string, string[]> = {
  import: ["export-date"],
  "who-at": ["current-only"],
  "lost-touch": ["days", "limit"],
  where: ["limit"],
  show: [],
  stats: [],
  note: ["text", "clear"],
  strength: [],
  role: ["company", "title", "clear"],
  fill: ["limit"],
  target: [],
  backup: [],
  restore: [],
  mcp: ["allow-changes"],
};
const GLOBAL_FLAGS = new Set(["db", "json", "help", "version"]);

function positiveInt(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || Number(value) < 1) {
    throw new UsageError(`--${flag} must be a positive whole number`);
  }
  return Number(value);
}

/** The one person a name or profile URL means. Unlike `show`, a list is not an answer here. */
function onePerson(db: SqlDatabase, query: string): ContactDetail {
  const found = show(db, query);
  if (!Array.isArray(found)) return found;
  if (found.length === 0) throw new RolodexError("no one matches that name or profile URL");
  throw new RolodexError(
    `${found.length} people match; use a full name or profile URL (rolodex show lists them)`,
  );
}

const strengthText = (p: { strength: number | null; estimate: number }) =>
  p.strength === null ? `${p.estimate} (estimate)` : String(p.strength);

/** Said in text output when no export lists companies, so empty answers make sense. */
const THIN_GUIDANCE =
  "\nNone of your LinkedIn exports list companies: LinkedIn removed them on December 20, 2026.\n" +
  "lost-touch, strength and note work now. To see who to fill in first, run: rolodex fill\n" +
  'Then save what you know with: rolodex role <name> --company "..." --title "..."\n';

const guidance = (db: SqlDatabase) => (isThin(stats(db)) ? THIN_GUIDANCE : "");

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
              `  skipped:      ${c.skippedRows} rows, ${c.skippedNoUrl} without a profile URL\n` +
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
        const res = show(db, args.join(" "));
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
      case "stats": {
        if (args.length > 0) throw new UsageError("stats takes no arguments");
        db = openDb(dbPath);
        const s = stats(db);
        out(s, () => {
          let text =
            `contacts:             ${s.contacts}\n` +
            `connections:          ${s.connections}\n` +
            `with current company: ${s.withCurrentCompany}\n` +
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
      case "target": {
        const [action, ...rest] = args;
        const company = rest.join(" ");
        if (action === "list" && rest.length === 0) {
          db = openDb(dbPath);
          const rows = listTargets(db);
          const thin = json || rows.some((t) => t.paths.length > 0) ? "" : guidance(db);
          out(rows, () => {
            if (rows.length === 0)
              return `No targets yet. Add one with: rolodex target add <company>\n${thin}`;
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
            )}${thin}`;
          });
          return 0;
        }
        if ((action !== "add" && action !== "remove") || rest.length === 0) {
          throw new UsageError(
            "usage: rolodex target add|remove <company>, or rolodex target list",
          );
        }
        db = openDb(dbPath);
        if (action === "add") {
          const res = addTarget(db, company);
          out(res, () =>
            res.added ? `Added ${res.target.name}.\n` : `${res.target.name} is already a target.\n`,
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
        const people = backup.notes.length;
        const roles = backup.roles.length;
        const targets = backup.targets.length;
        out(
          { file, people, roles, targets },
          () =>
            `Saved notes for ${people} people, roles for ${roles} people and ${targets} target(s) to ${file}.\n` +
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
