// Turns a drop or a file pick into an `ImportInput`. Collects file handles
// only and never reads contents: the core's allowlist decides what is opened.
import { AppError } from "./client";
import type { ImportInput, PathFile } from "./protocol";

/** `Folder/sub/file.csv`: the folder, one level of subfolders, the file. */
const MAX_SEGMENTS = 3;
/** Stands in for a folder name when loose files are dropped; has no date, so the app asks. */
const LOOSE_NAME = "dropped files";

const isCsv = (name: string) => /\.csv$/i.test(name);

const entryFile = (e: FileSystemFileEntry) =>
  new Promise<File>((resolve, reject) => e.file(resolve, reject));

/** Every child of a folder. `readEntries` returns batches, so read until one is empty. */
async function readAll(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = dir.createReader();
  const out: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (batch.length === 0) return out;
    out.push(...batch);
  }
}

async function walk(dir: FileSystemDirectoryEntry, path: string, out: PathFile[]): Promise<void> {
  const depth = path.split("/").length + 1;
  if (depth > MAX_SEGMENTS) return;
  for (const entry of await readAll(dir)) {
    const child = `${path}/${entry.name}`;
    if (entry.isDirectory) await walk(entry as FileSystemDirectoryEntry, child, out);
    else if (isCsv(entry.name)) {
      out.push({ path: child, file: await entryFile(entry as FileSystemFileEntry) });
    }
  }
}

/** One zip, or loose CSV files from an unpacked export. */
function fromLooseFiles(files: File[]): ImportInput {
  const [first] = files;
  if (!first) throw new AppError("NO_FILES", "nothing to import");
  if (files.every((f) => isCsv(f.name))) {
    return {
      kind: "folder",
      name: LOOSE_NAME,
      files: files.map((f) => ({ path: f.name, file: f })),
    };
  }
  if (files.length > 1) throw new AppError("TOO_MANY", "more than one export");
  return { kind: "zip", file: first };
}

/** Read a drop. Call it directly in the `drop` handler: the browser empties the list afterwards. */
export async function readDrop(items: Iterable<DataTransferItem>): Promise<ImportInput> {
  // Take every entry and file before the first await.
  const dirs: FileSystemDirectoryEntry[] = [];
  const files: File[] = [];
  for (const item of items) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry?.();
    if (entry?.isDirectory) {
      dirs.push(entry as FileSystemDirectoryEntry);
      continue;
    }
    const file = item.getAsFile();
    if (file) files.push(file);
  }

  const [dir] = dirs;
  if (!dir) return fromLooseFiles(files);
  if (dirs.length > 1 || files.length > 0) throw new AppError("TOO_MANY", "more than one export");
  const out: PathFile[] = [];
  await walk(dir, dir.name, out);
  return { kind: "folder", name: dir.name, files: out };
}

/** Read the zip picker, or the folder picker (`webkitdirectory`). */
export function readPick(files: Iterable<File>): ImportInput {
  const all = [...files];
  const root = all.find((f) => f.webkitRelativePath)?.webkitRelativePath.split("/")[0];
  if (!root) return fromLooseFiles(all);
  return {
    kind: "folder",
    name: root,
    files: all
      .map((file) => ({ path: file.webkitRelativePath, file }))
      .filter(({ path }) => isCsv(path) && path.split("/").length <= MAX_SEGMENTS),
  };
}
