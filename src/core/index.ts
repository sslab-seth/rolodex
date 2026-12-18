// Portable core API: runs on Bun and in browsers. It imports no `bun:*` or
// `node:*` module and does not touch the `Bun` or `process` globals
// (tests/portable.test.ts enforces this). Interfaces import from `bun.ts`
// (CLI, MCP server) or `browser.ts` (web app), which add the runtime pieces.
export {
  ALLOWED_FILES,
  type ExportFileLike,
  type ExportKind,
  type ExportSource,
  openExportBytes,
  openExportFile,
  openExportFiles,
} from "./archive";
export { ArchiveError, CsvError, ImportError, RolodexError, UsageError } from "./errors";
export { type ImportCounts, type ImportResult, importExport } from "./import";
export {
  type ContactDetail,
  type ContactMatch,
  type EmploymentEntry,
  type ImportSummary,
  type LostTouchRow,
  lostTouch,
  type Stats,
  show,
  showById,
  stats,
  type WhereResult,
  type WhereRow,
  type WhoAtRow,
  where,
  whoAt,
} from "./queries";
export { migrate, SCHEMA_VERSION } from "./schema";
export type { SqlDatabase, SqlParams, SqlValue } from "./sql";
export { WasmSqlDatabase } from "./wasm";
