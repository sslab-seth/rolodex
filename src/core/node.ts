// Node entry point: the portable core plus the pieces that need the filesystem.
// The Claude Desktop extension runs on this; the CLI uses `bun.ts`.

export * from "./index";
export { openExport, readBackupFile, writeBackupFile } from "./node/fs";
export { defaultDbPath } from "./node/paths";
export { NodeSqlDatabase, openDb } from "./node/sqlite";
