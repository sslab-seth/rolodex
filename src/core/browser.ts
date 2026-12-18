// Browser entry point: the portable core plus SQLite WASM storage in OPFS.
// The web app imports from here.
import sqlite3InitModule, { type SAHPoolUtil, type Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import { RolodexError } from "./errors";
import { migrate } from "./schema";
import type { SqlDatabase } from "./sql";
import { WasmSqlDatabase } from "./wasm";

export * from "./index";

const POOL_NAME = "rolodex-sahpool";

export interface BrowserDbOptions {
  /** Database file name inside the pool. Default `rolodex.db`. */
  name?: string;
  /** Open an in-memory database and never touch OPFS. */
  memory?: boolean;
  /** When OPFS can't be used, open in memory instead of throwing. Default true. */
  fallback?: boolean;
  /** An already initialized sqlite3 module (tests). Default: `await sqlite3InitModule()`. */
  sqlite3?: Sqlite3Static;
}

export interface BrowserDb {
  db: SqlDatabase;
  /** `opfs` persists across reloads; `memory` is lost when the page or Worker ends. */
  storage: "opfs" | "memory";
  /** Close the database and, for OPFS, delete its files. */
  destroy(): Promise<void>;
}

/**
 * Open the rolodex database in the browser, migrated to the current schema.
 *
 * Call from a dedicated Worker: the `opfs-sahpool` VFS works only there, and
 * holds one connection per origin, so a second tab can't open it. Without
 * OPFS (main thread, private browsing, old browser, another tab) the database
 * is opened in memory and `storage` is `"memory"`, unless `fallback` is false,
 * in which case a `RolodexError` with code `STORAGE_UNAVAILABLE` is thrown.
 */
export async function openBrowserDb(opts: BrowserDbOptions = {}): Promise<BrowserDb> {
  const sqlite3 = opts.sqlite3 ?? (await sqlite3InitModule());
  const fallback = opts.fallback ?? true;

  let pool: SAHPoolUtil | null = null;
  let failure: unknown = null;
  if (!opts.memory) {
    if (typeof sqlite3.installOpfsSAHPoolVfs !== "function") {
      failure = new Error("opfs-sahpool VFS is not available in this build");
    } else {
      try {
        // Without `preserveOnInitFailure`, a failed setup deletes the pool. If the other
        // tab lets go of its lock at that moment, the user's saved data goes with it.
        pool = await sqlite3.installOpfsSAHPoolVfs({
          name: POOL_NAME,
          preserveOnInitFailure: true,
        });
      } catch (e) {
        failure = e;
      }
    }
    if (failure !== null && !fallback) {
      throw new RolodexError(
        "rolodex storage is unavailable (open in another tab?)",
        "STORAGE_UNAVAILABLE",
        { cause: failure },
      );
    }
  }

  const raw = pool
    ? new pool.OpfsSAHPoolDb(`/${opts.name ?? "rolodex.db"}`)
    : new sqlite3.oo1.DB(":memory:", "c");
  const db = new WasmSqlDatabase(raw);
  try {
    migrate(db);
  } catch (e) {
    db.close();
    throw e;
  }

  return {
    db,
    storage: pool ? "opfs" : "memory",
    async destroy() {
      db.close();
      if (pool) await pool.wipeFiles();
    },
  };
}
