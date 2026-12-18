import type { Database, PreparedStatement } from "@sqlite.org/sqlite-wasm";
import type { SqlDatabase, SqlParams, SqlValue } from "./sql";

/**
 * `SqlDatabase` over an open SQLite WASM oo1 `Database` (OPFS or `:memory:`).
 * The caller opens the database and runs `migrate`. Only types are imported
 * from the driver, so this module is portable and testable under Bun.
 */
export class WasmSqlDatabase implements SqlDatabase {
  private readonly db: Database;
  private readonly cache = new Map<string, PreparedStatement>();

  constructor(db: Database) {
    this.db = db;
    this.db.exec("PRAGMA foreign_keys = ON");
  }

  private stmt(sql: string): PreparedStatement {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }

  /** Run `fn` on the cached statement with `params` bound; always reset afterwards. */
  private use<T>(sql: string, params: SqlParams | undefined, fn: (s: PreparedStatement) => T): T {
    const s = this.stmt(sql);
    try {
      if (params) {
        const keys = Object.keys(params);
        if (keys.length > 0) {
          // oo1 needs the "$" prefix on named bind keys; callers pass bare names.
          const bound: Record<string, SqlValue> = {};
          for (const k of keys) bound[`$${k}`] = params[k] as SqlValue;
          s.bind(bound);
        }
      }
      return fn(s);
    } finally {
      // An un-reset statement holds a read transaction open and breaks the next BEGIN.
      s.reset(true);
    }
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  get<T>(sql: string, params?: SqlParams): T | null {
    return this.use(sql, params, (s) => (s.step() ? (s.get({}) as T) : null));
  }

  all<T>(sql: string, params?: SqlParams): T[] {
    return this.use(sql, params, (s) => {
      const rows: T[] = [];
      while (s.step()) rows.push(s.get({}) as T);
      return rows;
    });
  }

  run(sql: string, params?: SqlParams): { changes: number } {
    return this.use(sql, params, (s) => {
      s.step();
      return { changes: Number(this.db.changes()) };
    });
  }

  transaction<T>(fn: () => T): T {
    return this.db.transaction(() => fn());
  }

  close(): void {
    for (const s of this.cache.values()) s.finalize();
    this.cache.clear();
    this.db.close();
  }
}
