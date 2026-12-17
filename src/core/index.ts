// Public core API. The CLI (and later the MCP server and web app) import only from here.
export { ALLOWED_FILES, type ExportKind, type ExportSource, openExport } from "./archive";
export { openDb, SCHEMA_VERSION } from "./db";
export { ArchiveError, CsvError, ImportError, RolodexError, UsageError } from "./errors";
export { type ImportCounts, type ImportResult, importExport } from "./import";
export { defaultDbPath } from "./paths";
export {
  type ContactDetail,
  type ContactMatch,
  type EmploymentEntry,
  type ImportSummary,
  type LostTouchRow,
  lostTouch,
  type Stats,
  show,
  stats,
  type WhereResult,
  type WhereRow,
  type WhoAtRow,
  where,
  whoAt,
} from "./queries";
