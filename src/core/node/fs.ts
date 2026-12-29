import { chmodSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  allowedName,
  baseName,
  buildSource,
  type ExportSource,
  MAX_ENTRY_BYTES,
  readZip,
  resolveExportDate,
} from "../archive";
import { checkBackupSize } from "../backup";
import { ArchiveError, UsageError } from "../errors";

function readFolder(dir: string): { files: Map<string, Uint8Array>; names: string[] } {
  const files = new Map<string, Uint8Array>();
  const names: string[] = [];
  const take = (full: string, name: string) => {
    names.push(name);
    const canon = allowedName(name);
    if (!canon || files.has(canon)) return;
    const st = statSync(full);
    if (!st.isFile()) return;
    if (st.size > MAX_ENTRY_BYTES) throw new ArchiveError(`${canon} is larger than the size limit`);
    files.set(canon, new Uint8Array(readFileSync(full)));
  };
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const e of entries) if (e.isFile()) take(join(dir, e.name), e.name);
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    for (const sub of readdirSync(join(dir, e.name), { withFileTypes: true })) {
      if (sub.isFile()) take(join(dir, e.name, sub.name), sub.name);
    }
  }
  return { files, names };
}

/** Open a LinkedIn export on disk (zip of any name, or an unpacked folder). Nothing is written to disk. */
export async function openExport(
  path: string,
  opts: { exportDate?: string } = {},
): Promise<ExportSource> {
  let st: ReturnType<typeof statSync>;
  try {
    st = statSync(path);
  } catch {
    throw new UsageError(`no such file or folder: ${path}`);
  }
  const sourceName = baseName(path);
  const exportDate = resolveExportDate(sourceName, opts);

  let contents: { files: Map<string, Uint8Array>; names: string[] };
  if (st.isDirectory()) contents = readFolder(path);
  else if (st.isFile()) contents = readZip(new Uint8Array(readFileSync(path)));
  else throw new UsageError(`not a file or folder: ${path}`);

  return buildSource(contents.files, sourceName, exportDate, contents.names);
}

/**
 * Write a new file that only the user can read (0600): a notes file, a person's record or the
 * Everyone CSV. Never overwrites one unless `overwrite` (the command line's --yes).
 */
export function writeBackupFile(path: string, text: string, overwrite = false): void {
  try {
    writeFileSync(path, text, { flag: overwrite ? "w" : "wx", mode: 0o600 });
    if (overwrite) chmodSync(path, 0o600); // the mode applies only to a new file
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EEXIST") throw new UsageError(`file already exists: ${path}`);
    if (code === "ENOENT") throw new UsageError(`no such folder for: ${path}`);
    throw e;
  }
}

/** Read a notes file as text, checking its size first. */
export function readBackupFile(path: string): string {
  const st = statSync(path, { throwIfNoEntry: false });
  if (!st?.isFile()) throw new UsageError(`no such file: ${path}`);
  checkBackupSize(st.size);
  return readFileSync(path, "utf8");
}
