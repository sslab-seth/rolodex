import { unzipSync } from "fflate";
import { ArchiveError, UsageError } from "./errors";
import { createSha256 } from "./hash";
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

/**
 * Files in the first installment LinkedIn sends for the larger archive, which has no
 * Connections.csv. Rolodex only compares names with these; it never opens them.
 */
const FIRST_INSTALLMENT_FILES = new Set(
  ["Profile.csv", "Positions.csv", "Registration.csv", "Education.csv", "Skills.csv"].map((f) =>
    f.toLowerCase(),
  ),
);

export const FIRST_INSTALLMENT_MESSAGE =
  "this is the first part of your LinkedIn export, which doesn't include your connections. LinkedIn emails a second, complete export, usually within a day: import that one. Nothing was changed";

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

/** A file from a dropped or selected folder (a browser `File`, or a test fake). */
export interface ExportFileLike {
  name: string;
  size: number;
  /** `Folder/sub/file.csv` for folder picks and drops; may be empty or absent. */
  webkitRelativePath?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

const allowedLower = new Map(ALLOWED_FILES.map((f) => [f.toLowerCase(), f]));

/** Last path segment; splits on `/` and `\`, ignoring trailing separators. */
export function baseName(p: string): string {
  const parts = p.replace(/[/\\]+$/, "").split(/[/\\]/);
  return parts[parts.length - 1] ?? "";
}

/** Canonical allowlisted name for a path, matched by basename (case-insensitive), or null. */
export function allowedName(entryPath: string): string | null {
  return allowedLower.get(baseName(entryPath).toLowerCase()) ?? null;
}

function kindFromName(name: string): ExportKind {
  const lower = name.toLowerCase();
  if (lower.startsWith("basic_")) return "basic";
  if (lower.startsWith("complete_")) return "complete";
  return "unknown";
}

/** Hash over sorted `name\0bytes` pairs, so a folder and its zip hash the same. */
function hashFiles(files: Map<string, Uint8Array>): string {
  const h = createSha256();
  for (const name of [...files.keys()].sort()) {
    h.update(name);
    h.update("\0");
    h.update(files.get(name) as Uint8Array);
    h.update("\0");
  }
  return h.hex();
}

/** The export date from `--export-date`, else from the source name. Checked before any bytes are read. */
export function resolveExportDate(sourceName: string, opts: { exportDate?: string } = {}): string {
  if (opts.exportDate !== undefined) {
    const d = parseIsoDate(opts.exportDate);
    if (!d) throw new UsageError("--export-date must be a valid YYYY-MM-DD date");
    return d;
  }
  const d = exportDateFromName(sourceName);
  if (!d) {
    throw new UsageError(
      "could not determine export date; pass --export-date YYYY-MM-DD",
      "EXPORT_DATE_REQUIRED",
    );
  }
  return d;
}

/**
 * Finish an export from its allowlisted files: requires Connections.csv, adds kind and hash.
 * `entryNames` are the paths of every file in the export, used only to recognise LinkedIn's
 * first installment when Connections.csv is missing.
 */
export function buildSource(
  files: Map<string, Uint8Array>,
  sourceName: string,
  exportDate: string,
  entryNames: Iterable<string> = [],
): ExportSource {
  if (!files.has("Connections.csv")) {
    for (const name of entryNames) {
      if (FIRST_INSTALLMENT_FILES.has(baseName(name).toLowerCase())) {
        throw new ArchiveError(FIRST_INSTALLMENT_MESSAGE, "FIRST_INSTALLMENT");
      }
    }
    throw new ArchiveError("export has no Connections.csv");
  }
  return {
    files,
    exportDate,
    kind: kindFromName(sourceName),
    sha256: hashFiles(files),
    sourceName,
  };
}

/**
 * Decompress only the allowlisted entries of a zip, within the size caps. `names` lists
 * every entry's path, read from the zip's directory without decompressing anything else.
 */
export function readZip(bytes: Uint8Array): { files: Map<string, Uint8Array>; names: string[] } {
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
  const names: string[] = [];
  let raw: Record<string, Uint8Array>;
  try {
    raw = unzipSync(bytes, {
      filter: (f) => {
        names.push(f.name);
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
  return { files, names };
}

/** Open an export zip from bytes (an upload, a fetch, a file read). Nothing is written anywhere. */
export async function openExportBytes(
  bytes: Uint8Array,
  sourceName: string,
  opts: { exportDate?: string } = {},
): Promise<ExportSource> {
  const exportDate = resolveExportDate(sourceName, opts);
  const { files, names } = readZip(bytes);
  return buildSource(files, sourceName, exportDate, names);
}

/** Open an export zip from a `File` (or any named `Blob`). The date comes from the name first. */
export async function openExportFile(
  file: Blob & { name: string },
  opts: { exportDate?: string } = {},
): Promise<ExportSource> {
  const sourceName = baseName(file.name);
  const exportDate = resolveExportDate(sourceName, opts);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { files, names } = readZip(bytes);
  return buildSource(files, sourceName, exportDate, names);
}

/**
 * Open an unpacked export from a dropped or selected folder. Matches the folder
 * rule on disk: top-level files first, then one level of subfolders. Only
 * allowlisted files are ever read; others are never opened.
 */
export async function openExportFiles(
  files: readonly ExportFileLike[],
  opts: { exportDate?: string; sourceName?: string } = {},
): Promise<ExportSource> {
  const segments = (f: ExportFileLike) =>
    (f.webkitRelativePath || f.name).split(/[/\\]/).filter((s) => s !== "");
  let sourceName = opts.sourceName;
  if (sourceName === undefined) {
    const first = files.find((f) => f.webkitRelativePath);
    const top = first ? segments(first)[0] : undefined;
    if (!top || !first || segments(first).length < 2) {
      throw new UsageError("could not determine the export folder name");
    }
    sourceName = top;
  }
  const exportDate = resolveExportDate(sourceName, opts);

  const candidates = files
    .map((f, i) => ({ f, i, depth: segments(f).length }))
    // folder/file or folder/sub/file; a bare name counts as top level.
    .filter((c) => c.depth <= 3)
    .sort((a, b) => Math.max(a.depth, 2) - Math.max(b.depth, 2) || a.i - b.i);

  const out = new Map<string, Uint8Array>();
  let total = 0;
  for (const { f } of candidates) {
    const canon = allowedName(f.name);
    if (!canon || out.has(canon)) continue;
    if (f.size > MAX_ENTRY_BYTES) throw new ArchiveError(`${canon} is larger than the size limit`);
    total += f.size;
    if (total > MAX_TOTAL_BYTES) throw new ArchiveError("export is larger than the size limit");
    const data = new Uint8Array(await f.arrayBuffer());
    if (data.length > MAX_ENTRY_BYTES) {
      throw new ArchiveError(`${canon} is larger than the size limit`);
    }
    out.set(canon, data);
  }
  return buildSource(
    out,
    sourceName,
    exportDate,
    files.map((f) => f.name),
  );
}
