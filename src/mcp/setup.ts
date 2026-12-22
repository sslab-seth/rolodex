// Startup for the MCP server: settings in, an open database and a list of problems out.
import { version } from "../../package.json" with { type: "json" };
import { sha256Hex } from "../core/hash";
import { importExport, RolodexError, restoreBackup, type SqlDatabase } from "../core/index";
import { openExport, readBackupFile } from "../core/node/fs";
import { defaultDbPath } from "../core/node/paths";
import { logDebug, type ServerContext } from "./server";

type Env = Record<string, string | undefined>;

/** An optional setting the user left empty can arrive as "" or as the literal "${user_config.x}". */
function setting(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return !value || value.startsWith("${") ? undefined : value;
}

const errorCode = (e: unknown) => (e as { code?: unknown } | null)?.code;

/**
 * Plain words for chat. Never includes a path, which would hold the user's account name,
 * or the text of an unexpected error.
 */
function explain(what: "LinkedIn export" | "notes file", e: unknown): string {
  const start = `The ${what} chosen in the settings wasn't loaded: `;
  switch (errorCode(e)) {
    case "USAGE_ERROR":
      return `${start}the file can't be found. It may have been moved or deleted.`;
    case "EACCES":
    case "EPERM":
      return `${start}this app isn't allowed to read it. Move the file to another folder, or allow access in your system's privacy settings, then choose it again.`;
    case "FIRST_INSTALLMENT":
      return `${start}it's the first part of the LinkedIn export, which doesn't include connections. LinkedIn emails a second, complete export, usually within a day. Choose that one in the settings.`;
    case "EXPORT_DATE_REQUIRED":
      return `${start}its name must contain the export date, as LinkedIn names it, like Complete_LinkedInDataExport_12-15-2026.zip.`;
    case "BACKUP_TOO_NEW":
      return `${start}it was made by a newer version of rolodex. Update rolodex.`;
  }
  return start + (e instanceof RolodexError ? `${e.message}.` : "something went wrong.");
}

function explainOpen(e: unknown): string {
  switch (errorCode(e)) {
    case "ERR_UNKNOWN_BUILTIN_MODULE":
    case "MODULE_NOT_FOUND":
      return "This version of Claude Desktop is too old for rolodex. Update Claude Desktop, then try again.";
    case "SCHEMA_TOO_NEW":
      return "The rolodex data on this computer was made by a newer version of rolodex. Update rolodex. Nothing was changed.";
    case "EACCES":
    case "EPERM":
      return "This app isn't allowed to read or write the rolodex data file.";
  }
  return "The rolodex data file couldn't be opened.";
}

const NOTES_KEY = "mcp_notes_sha";

/**
 * Restore a notes file once. Doing it on every start would bring back notes and targets the
 * user has since removed. If the file has people no export has yet, it is tried again after
 * the next import, so choosing the notes before the export doesn't lose them.
 */
function restoreOnce(db: SqlDatabase, path: string): string | null {
  const text = readBackupFile(path);
  const sha = sha256Hex(text);
  const { n } = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM imports") as { n: number };
  const incomplete = `${sha}:${n}`;
  const seen = db.get<{ value: string }>("SELECT value FROM meta WHERE key = $k", { k: NOTES_KEY });
  if (seen?.value === sha || seen?.value === incomplete) return null;

  const missing = restoreBackup(db, text).notFound.length;
  db.run(
    "INSERT INTO meta (key, value) VALUES ($k, $v) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    { k: NOTES_KEY, v: missing > 0 ? incomplete : sha },
  );
  return missing > 0
    ? `Some notes in the notes file weren't loaded, because the people they are about aren't in the imported LinkedIn export (${missing} in total).`
    : null;
}

/**
 * Open the database and load the files chosen in the settings. Never throws: a server that
 * exits only shows "disconnected", while a running one can say what is wrong.
 */
export async function setUp(
  env: Env,
  openDb: (path: string) => SqlDatabase,
): Promise<ServerContext> {
  const ctx: ServerContext = {
    db: null,
    problems: [],
    allowChanges: env.ROLODEX_ALLOW_CHANGES === "true",
    version,
  };
  const attempt = async (
    run: () => string | null | Promise<string | null>,
    problem: (e: unknown) => string,
  ) => {
    try {
      const found = await run();
      if (found) ctx.problems.push(found);
    } catch (e) {
      logDebug(e);
      ctx.problems.push(problem(e));
    }
  };

  await attempt(() => {
    ctx.db = openDb(defaultDbPath(env));
    return null;
  }, explainOpen);
  const { db } = ctx;
  if (!db) return ctx;

  const exportPath = setting(env, "ROLODEX_EXPORT");
  if (exportPath) {
    await attempt(
      async () => {
        importExport(db, await openExport(exportPath));
        return null;
      },
      (e) => explain("LinkedIn export", e),
    );
  }
  const notesPath = setting(env, "ROLODEX_NOTES");
  if (notesPath) {
    await attempt(
      () => restoreOnce(db, notesPath),
      (e) => explain("notes file", e),
    );
  }

  // SQLite itself now refuses writes, whatever a tool tries.
  if (!ctx.allowChanges) db.exec("PRAGMA query_only = ON");
  return ctx;
}
