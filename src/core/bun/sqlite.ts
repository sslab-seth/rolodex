import { Database } from "bun:sqlite";
import { openDbFile } from "../node/dbfile";
import type { SqlDatabase, SqlParams } from "../sql";

/** `SqlDatabase` over `bun:sqlite`. `db.query` already caches statements by SQL text. */
export class BunSqlDatabase implements SqlDatabase {
  readonly raw: Database;

  constructor(raw: Database) {
    this.raw = raw;
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  get<T>(sql: string, params: SqlParams = {}): T | null {
    return this.raw.query<T, SqlParams>(sql).get(params);
  }

  all<T>(sql: string, params: SqlParams = {}): T[] {
    return this.raw.query<T, SqlParams>(sql).all(params);
  }

  run(sql: string, params: SqlParams = {}): { changes: number } {
    return { changes: this.raw.query(sql).run(params).changes };
  }

  transaction<T>(fn: () => T): T {
    // IMMEDIATE, as in the Node driver: wait for another process instead of failing.
    return this.raw.transaction(fn).immediate();
  }

  close(): void {
    this.raw.close();
  }
}

/** Open or create the rolodex database with `bun:sqlite`. */
export function openDb(path: string): BunSqlDatabase {
  return openDbFile(path, (p) => new BunSqlDatabase(new Database(p, { strict: true })));
}
