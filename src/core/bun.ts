// Bun entry point: the portable core plus the pieces that need the filesystem.
// The CLI imports from here, and `rolodex mcp` runs on it.

export { BunSqlDatabase, openDb } from "./bun/sqlite";
export * from "./index";
export { openExport, readBackupFile, writeBackupFile } from "./node/fs";
export { defaultDbPath } from "./node/paths";
