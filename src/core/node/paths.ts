import { homedir } from "node:os";
import { join } from "node:path";

/** `ROLODEX_DB`, else `$XDG_DATA_HOME/rolodex/rolodex.db`, else `~/.local/share/rolodex/rolodex.db`. */
export function defaultDbPath(env: Record<string, string | undefined> = process.env): string {
  if (env.ROLODEX_DB) return env.ROLODEX_DB;
  if (env.XDG_DATA_HOME) return join(env.XDG_DATA_HOME, "rolodex", "rolodex.db");
  return join(homedir(), ".local", "share", "rolodex", "rolodex.db");
}
