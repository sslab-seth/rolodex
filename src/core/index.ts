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
export {
  checkBackupSize,
  createBackup,
  isEmptyBackup,
  type NotesBackup,
  parseBackup,
  type RestoreResult,
  restoreBackup,
} from "./backup";
export {
  type Closeness,
  cleanRole,
  closeness,
  hasTitleWords,
  roleWords,
} from "./closeness";
export {
  ArchiveError,
  CsvError,
  ImportError,
  PersonExistsError,
  RolodexError,
  UsageError,
} from "./errors";
export {
  type CompanyCandidate,
  companyCandidates,
  findNamesInText,
  MAX_PASTE_CHARS,
  type NameMatches,
  setCompanyFor,
} from "./fillcompany";
export { type ImportCounts, type ImportResult, importExport } from "./import";
export {
  type ContactNote,
  estimateStrength,
  getNote,
  MAX_NOTE_CHARS,
  setNote,
} from "./notes";
export {
  addBusinessDays,
  cleanDay,
  cleanPitch,
  clearOutreach,
  type Draft,
  draftMessage,
  FOLLOW_UP_DAYS,
  getOutreach,
  getPitch,
  isStage,
  listOutreach,
  localDay,
  MAX_OUTREACH_LIST,
  MAX_PITCH_CHARS,
  OUTREACH_STAGES,
  type Outreach,
  type OutreachChange,
  type OutreachEvent,
  type OutreachList,
  type OutreachRow,
  type OutreachStage,
  setOutreach,
  setPitch,
} from "./outreach";
export {
  addPerson,
  CONTACT_TABLES,
  cleanHowKnown,
  cleanName,
  deletedKeys,
  deletePerson,
  dismissMerge,
  editPerson,
  isAddedByYou,
  isDeletedKey,
  isDeletedLink,
  MAX_HOW_KNOWN_CHARS,
  MAX_NAME_CHARS,
  type MergePreview,
  type MergeSuggestion,
  mergePeople,
  mergeSuggestions,
  type NewPerson,
  nameKey,
  PERSON_KEY_PREFIX,
  type PersonChange,
  type PersonRecord,
  personRecord,
  previewMerge,
  undeletePerson,
} from "./people";
export {
  type ContactDetail,
  type ContactMatch,
  countByName,
  type EmploymentEntry,
  type ImportSummary,
  isThin,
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
export {
  type ContactRole,
  cleanCompany,
  cleanTitle,
  type FillInList,
  type FillInRow,
  fillInList,
  getRole,
  MAX_FILL_IN,
  MAX_ROLE_CHARS,
  type RankedRow,
  rankRows,
  setRole,
} from "./roles";
export { migrate, SCHEMA_VERSION } from "./schema";
export type { SqlDatabase, SqlParams, SqlValue } from "./sql";
export {
  addTarget,
  findTarget,
  getSearchRole,
  listTargets,
  MAX_TARGET_CHARS,
  type PathReason,
  removeTarget,
  setSearchRole,
  setTargetRole,
  type Target,
  type TargetPath,
  type TargetRow,
  targetMatches,
} from "./targets";
export { WasmSqlDatabase } from "./wasm";
export {
  type DataSummary,
  dataSummary,
  formatBytes,
  getLastBackup,
  recordBackup,
} from "./yourdata";
