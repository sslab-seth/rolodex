import { homedir } from "node:os";
import { join, win32 } from "node:path";

/**
 * `ROLODEX_DB`, else `$XDG_DATA_HOME/rolodex/rolodex.db`, else on Windows
 * `%LOCALAPPDATA%\rolodex\rolodex.db` (or `<home>\AppData\Local\…` when it isn't set),
 * else `~/.local/share/rolodex/rolodex.db`. The platform is a parameter so tests run anywhere.
 */
export function defaultDbPath(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  if (env.ROLODEX_DB) return env.ROLODEX_DB;
  if (env.XDG_DATA_HOME) return join(env.XDG_DATA_HOME, "rolodex", "rolodex.db");
  if (platform === "win32") {
    const local = env.LOCALAPPDATA?.trim()
      ? env.LOCALAPPDATA
      : win32.join(homedir(), "AppData", "Local");
    return win32.join(local, "rolodex", "rolodex.db");
  }
  return join(homedir(), ".local", "share", "rolodex", "rolodex.db");
}
