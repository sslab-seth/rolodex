import { readdirSync, readFileSync, statSync } from "node:fs";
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
import { ArchiveError, UsageError } from "../errors";

function readFolder(dir: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const take = (full: string, name: string) => {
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
  return files;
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

  let files: Map<string, Uint8Array>;
  if (st.isDirectory()) files = readFolder(path);
  else if (st.isFile()) files = readZip(new Uint8Array(await Bun.file(path).arrayBuffer()));
  else throw new UsageError(`not a file or folder: ${path}`);

  return buildSource(files, sourceName, exportDate);
}
