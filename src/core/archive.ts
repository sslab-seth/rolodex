import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { unzipSync } from "fflate";
import { ArchiveError, UsageError } from "./errors";
import { exportDateFromName, parseIsoDate } from "./normalize";

/**
 * The only export files rolodex ever decompresses or reads. Everything else
 * (Profile.csv with address and birth date, ads, logins, searches) is never opened.
 */
export const ALLOWED_FILES: readonly string[] = [
  "Connections.csv",
  "messages.csv",
  "Invitations.csv",
  "Endorsement_Received_Info.csv",
  "Endorsement_Given_Info.csv",
];

export const MAX_ENTRY_BYTES = 50 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 200 * 1024 * 1024;

export type ExportKind = "basic" | "complete" | "unknown";

export interface ExportSource {
  /** Allowlisted basename -> bytes. */
  files: Map<string, Uint8Array>;
  exportDate: string;
  kind: ExportKind;
  sha256: string;
  sourceName: string;
}

const allowedLower = new Map(ALLOWED_FILES.map((f) => [f.toLowerCase(), f]));

/** Canonical allowlisted name for a path, matched by basename (case-insensitive), or null. */
function allowedName(entryPath: string): string | null {
  return allowedLower.get(basename(entryPath).toLowerCase()) ?? null;
}

function kindFromName(name: string): ExportKind {
  const lower = name.toLowerCase();
  if (lower.startsWith("basic_")) return "basic";
  if (lower.startsWith("complete_")) return "complete";
  return "unknown";
}

/** Hash over sorted `name\0bytes` pairs, so a folder and its zip hash the same. */
function hashFiles(files: Map<string, Uint8Array>): string {
  const h = createHash("sha256");
  for (const name of [...files.keys()].sort()) {
    h.update(name);
    h.update("\0");
    h.update(files.get(name) as Uint8Array);
    h.update("\0");
  }
  return h.digest("hex");
}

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

function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  if (
    bytes.length < 4 ||
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    bytes[2] !== 0x03 ||
    bytes[3] !== 0x04
  ) {
    throw new ArchiveError("not a zip file or export folder");
  }
  let total = 0;
  const seen = new Set<string>();
  let raw: Record<string, Uint8Array>;
  try {
    raw = unzipSync(bytes, {
      filter: (f) => {
        const canon = allowedName(f.name);
        if (!canon || seen.has(canon)) return false;
        if (f.originalSize > MAX_ENTRY_BYTES) {
          throw new ArchiveError(`${canon} is larger than the size limit`);
        }
        total += f.originalSize;
        if (total > MAX_TOTAL_BYTES) throw new ArchiveError("export is larger than the size limit");
        seen.add(canon);
        return true;
      },
    });
  } catch (e) {
    if (e instanceof ArchiveError) throw e;
    throw new ArchiveError("could not read zip file (corrupt or truncated)");
  }
  const files = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(raw)) {
    const canon = allowedName(name);
    if (!canon) continue;
    // Declared sizes can lie; check the real size too.
    if (data.length > MAX_ENTRY_BYTES)
      throw new ArchiveError(`${canon} is larger than the size limit`);
    files.set(canon, data);
  }
  return files;
}

/** Open a LinkedIn export (zip of any name, or an unpacked folder). Nothing is written to disk. */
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
  const sourceName = basename(path.replace(/[/\\]+$/, ""));

  let exportDate: string | null;
  if (opts.exportDate !== undefined) {
    exportDate = parseIsoDate(opts.exportDate);
    if (!exportDate) throw new UsageError("--export-date must be a valid YYYY-MM-DD date");
  } else {
    exportDate = exportDateFromName(sourceName);
    if (!exportDate) {
      throw new UsageError("could not determine export date; pass --export-date YYYY-MM-DD");
    }
  }

  let files: Map<string, Uint8Array>;
  if (st.isDirectory()) files = readFolder(path);
  else if (st.isFile()) files = readZip(new Uint8Array(await Bun.file(path).arrayBuffer()));
  else throw new UsageError(`not a file or folder: ${path}`);

  if (!files.has("Connections.csv")) throw new ArchiveError("export has no Connections.csv");

  return {
    files,
    exportDate,
    kind: kindFromName(sourceName),
    sha256: hashFiles(files),
    sourceName,
  };
}
