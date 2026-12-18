// Storage adapter shared by bun:sqlite (CLI) and SQLite WASM (browser).

export type SqlValue = string | number | bigint | null | Uint8Array;

/** Param keys are bare names (`{ sha }`); the SQL text names them with a `$` (`$sha`). */
export type SqlParams = Record<string, SqlValue>;

export interface SqlDatabase {
  /** Run one or more statements with no params. */
  exec(sql: string): void;
  /** First row, or `null` when there is none. */
  get<T>(sql: string, params?: SqlParams): T | null;
  all<T>(sql: string, params?: SqlParams): T[];
  run(sql: string, params?: SqlParams): { changes: number };
  /** BEGIN/COMMIT around `fn`; ROLLBACK and rethrow if it throws. Not re-entrant. */
  transaction<T>(fn: () => T): T;
  close(): void;
}
