// Bun entry point: the portable core plus the pieces that need the filesystem.
// The CLI and the MCP server import from here.

export { openExport, readBackupFile, writeBackupFile } from "./bun/fs";
export { defaultDbPath } from "./bun/paths";
export { BunSqlDatabase, openDb } from "./bun/sqlite";
export * from "./index";
