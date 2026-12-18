import { createRequire } from "node:module";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { SqlDatabase, SqlParams } from "../sql";
import { openDbFile } from "./dbfile";

/** `SqlDatabase` over Node's built-in `node:sqlite`. */
export class NodeSqlDatabase implements SqlDatabase {
  readonly raw: DatabaseSync;
  private readonly cache = new Map<string, StatementSync>();

  constructor(raw: DatabaseSync) {
    this.raw = raw;
  }

  private stmt(sql: string): StatementSync {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  get<T>(sql: string, params: SqlParams = {}): T | null {
    return (this.stmt(sql).get(params) ?? null) as T | null;
  }

  all<T>(sql: string, params: SqlParams = {}): T[] {
    return this.stmt(sql).all(params) as T[];
  }

  run(sql: string, params: SqlParams = {}): { changes: number } {
    return { changes: Number(this.stmt(sql).run(params).changes) };
  }

  transaction<T>(fn: () => T): T {
    // IMMEDIATE: Claude Desktop can start the server twice at once. A plain BEGIN that reads
    // before it writes would fail instead of waiting for the other process.
    this.raw.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.raw.exec("COMMIT");
      return result;
    } catch (e) {
      try {
        this.raw.exec("ROLLBACK");
      } catch {
        // SQLite already rolled back; the original error is the useful one.
      }
      throw e;
    }
  }

  close(): void {
    this.cache.clear();
    this.raw.close();
  }
}

/**
 * Open or create the rolodex database with `node:sqlite`. The module is loaded here,
 * not imported at the top, so a Node without it fails in a way the caller can explain.
 */
export function openDb(path: string): NodeSqlDatabase {
  const sqlite = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  return openDbFile(path, (p) => new NodeSqlDatabase(new sqlite.DatabaseSync(p)));
}
