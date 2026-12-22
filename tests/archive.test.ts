import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type ExportFileLike,
  MAX_ENTRY_BYTES,
  openExportBytes,
  openExportFile,
  openExportFiles,
} from "../src/core/archive";
import { openExport } from "../src/core/bun";
import { ArchiveError, UsageError } from "../src/core/errors";
import { toZip, writeFolder } from "./fixtures/generate";
import { cleanup, FIXTURE_DATE, FIXTURE_DIR, fixtureFiles, tmpDir } from "./helpers";

afterEach(cleanup);

const ZIP_NAME = "Complete_LinkedInDataExport_12-15-2026.zip.zip";

function writeZip(name: string, files: Map<string, string | Uint8Array>): string {
  const p = join(tmpDir(), name);
  writeFileSync(p, toZip(files));
  return p;
}

describe("openExport", () => {
  test("opens zip with .zip.zip name", async () => {
    const src = await openExport(writeZip(ZIP_NAME, fixtureFiles()));
    expect(src.kind).toBe("complete");
    expect(src.exportDate).toBe("2026-12-15");
    expect(src.sourceName).toBe(ZIP_NAME);
    expect([...src.files.keys()].sort()).toEqual([
      "Connections.csv",
      "Endorsement_Given_Info.csv",
      "Endorsement_Received_Info.csv",
      "Invitations.csv",
      "messages.csv",
    ]);
  });

  test("opens folder", async () => {
    const dir = writeFolder(join(tmpDir(), "Basic_LinkedInDataExport_12-14-2026"), fixtureFiles());
    const src = await openExport(dir);
    expect(src.kind).toBe("basic");
    expect(src.exportDate).toBe("2026-12-14");
    expect(src.files.size).toBe(5);
  });

  test("finds allowlisted files one folder deep", async () => {
    const files = new Map<string, string>([["Network/Connections.csv", "x"]]);
    const src = await openExport(writeZip("Basic_x_01-02-2026.zip", files));
    expect(src.files.has("Connections.csv")).toBe(true);
    const dir = writeFolder(join(tmpDir(), "Basic_01-02-2026"), files);
    expect((await openExport(dir)).files.has("Connections.csv")).toBe(true);
  });

  test("rejects non-zip file", async () => {
    const p = join(tmpDir(), "Basic_12-14-2026.zip");
    writeFileSync(p, "not a zip at all");
    await expect(openExport(p)).rejects.toBeInstanceOf(ArchiveError);
  });

  test("rejects truncated zip", async () => {
    const bytes = toZip(fixtureFiles());
    const p = join(tmpDir(), "Basic_12-14-2026.zip");
    writeFileSync(p, bytes.slice(0, Math.floor(bytes.length / 2)));
    await expect(openExport(p)).rejects.toBeInstanceOf(ArchiveError);
  });

  test("rejects entry over size cap", async () => {
    const files = new Map<string, string | Uint8Array>(fixtureFiles());
    files.set("messages.csv", new Uint8Array(MAX_ENTRY_BYTES + 1024));
    const p = writeZip(ZIP_NAME, files);
    await expect(openExport(p)).rejects.toThrow(/size limit/);
  });

  test("ignores non-allowlisted files", async () => {
    const files = new Map<string, string>(fixtureFiles());
    files.set("Profile.csv", "First Name,Birth Date\nROLODEX-SENTINEL-PROFILE,1990-01-01\n");
    files.set("Ad_Targeting.csv", "x\nROLODEX-SENTINEL-AD\n");
    const src = await openExport(writeZip(ZIP_NAME, files));
    expect(src.files.has("Profile.csv")).toBe(false);
    const all = new TextDecoder().decode(Buffer.concat([...src.files.values()]));
    expect(all).not.toContain("ROLODEX-SENTINEL-PROFILE");
    expect(all).not.toContain("ROLODEX-SENTINEL-AD");
  });

  test("export date from name", async () => {
    const src = await openExport(
      writeZip("Basic_LinkedInDataExport_01-31-2027.zip", fixtureFiles()),
    );
    expect(src.exportDate).toBe("2027-01-31");
  });

  test("export date flag overrides", async () => {
    const src = await openExport(writeZip(ZIP_NAME, fixtureFiles()), { exportDate: "2026-12-21" });
    expect(src.exportDate).toBe("2026-12-21");
    await expect(openExport(FIXTURE_DIR, { exportDate: "2026-02-30" })).rejects.toBeInstanceOf(
      UsageError,
    );
  });

  test("missing date is UsageError", async () => {
    await expect(openExport(FIXTURE_DIR)).rejects.toBeInstanceOf(UsageError);
  });

  test("missing path is UsageError", async () => {
    await expect(openExport(join(tmpDir(), "nope_12-14-2026"))).rejects.toBeInstanceOf(UsageError);
  });

  test("missing Connections.csv is ArchiveError", async () => {
    const files = new Map(fixtureFiles());
    files.delete("Connections.csv");
    await expect(openExport(writeZip(ZIP_NAME, files))).rejects.toBeInstanceOf(ArchiveError);
  });

  test("folder and zip of same files have equal sha256", async () => {
    const zip = await openExport(writeZip(ZIP_NAME, fixtureFiles()));
    const folder = await openExport(FIXTURE_DIR, { exportDate: "2026-12-15" });
    expect(zip.sha256).toBe(folder.sha256);
    expect(zip.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

const enc = new TextEncoder();

/** A folder-pick file; `arrayBuffer` throws for files the importer must never read. */
function fakeFile(
  path: string,
  body: string | Uint8Array,
  opts: { forbidden?: boolean; size?: number } = {},
): ExportFileLike {
  const bytes = typeof body === "string" ? enc.encode(body) : body;
  const name = path.split("/").pop() as string;
  return {
    name,
    size: opts.size ?? bytes.length,
    webkitRelativePath: path,
    arrayBuffer: async () => {
      if (opts.forbidden) throw new Error(`read of ${path} is not allowed`);
      return bytes.slice().buffer as ArrayBuffer;
    },
  };
}

const folderList = (root: string, files: Map<string, string>) =>
  [...files].map(([n, body]) => fakeFile(`${root}/${n}`, body));

describe("openExportBytes / openExportFile", () => {
  test("openExportBytes: zip bytes equal openExport(path) hash", async () => {
    const zip = toZip(fixtureFiles());
    const fromPath = await openExport(writeZip(ZIP_NAME, fixtureFiles()));
    const fromBytes = await openExportBytes(zip, ZIP_NAME);
    expect(fromBytes.sha256).toBe(fromPath.sha256);
    expect(fromBytes.kind).toBe("complete");
    expect(fromBytes.exportDate).toBe("2026-12-15");
    expect(fromBytes.sourceName).toBe(ZIP_NAME);
  });

  test("openExportFile: File from zip, date from file.name", async () => {
    const file = new File(
      [toZip(fixtureFiles()) as Uint8Array<ArrayBuffer>],
      "Basic_LinkedInDataExport_01-31-2027.zip",
    );
    const src = await openExportFile(file);
    expect(src.exportDate).toBe("2027-01-31");
    expect(src.kind).toBe("basic");
    expect(src.files.size).toBe(5);
    const folder = await openExport(FIXTURE_DIR, { exportDate: "2027-01-31" });
    expect(src.sha256).toBe(folder.sha256);
  });

  test("openExportFile: no date in name throws UsageError before reading bytes", async () => {
    let read = false;
    const fake = Object.assign(new Blob([toZip(fixtureFiles()) as Uint8Array<ArrayBuffer>]), {
      name: "export.zip",
    });
    fake.arrayBuffer = async () => {
      read = true;
      throw new Error("must not read");
    };
    await expect(openExportFile(fake)).rejects.toBeInstanceOf(UsageError);
    expect(read).toBe(false);
    const ok = await openExportFile(
      new File([toZip(fixtureFiles()) as Uint8Array<ArrayBuffer>], "export.zip"),
      {
        exportDate: "2026-12-15",
      },
    );
    expect(ok.exportDate).toBe("2026-12-15");
  });

  test("openExportBytes: non-zip bytes throw ArchiveError", async () => {
    await expect(openExportBytes(enc.encode("not a zip"), ZIP_NAME)).rejects.toBeInstanceOf(
      ArchiveError,
    );
    const half = toZip(fixtureFiles()).slice(0, 200);
    await expect(openExportBytes(half, ZIP_NAME)).rejects.toBeInstanceOf(ArchiveError);
  });
});

describe("openExportFiles", () => {
  const ROOT = "Basic_LinkedInDataExport_12-15-2026";

  test("openExportFiles: folder list hashes the same as the folder on disk", async () => {
    const src = await openExportFiles(folderList(ROOT, fixtureFiles()));
    const disk = await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE });
    expect(src.sha256).toBe(disk.sha256);
    expect(src.sourceName).toBe(ROOT);
    expect(src.exportDate).toBe(FIXTURE_DATE);
    expect(src.kind).toBe("basic");
  });

  test("openExportFiles: never reads non-allowlisted files", async () => {
    const list = [
      fakeFile(`${ROOT}/Profile.csv`, "ROLODEX-SENTINEL-PROFILE", { forbidden: true }),
      fakeFile(`${ROOT}/Ads/Ad_Targeting.csv`, "x", { forbidden: true }),
      fakeFile(`${ROOT}/media/photo.jpg`, new Uint8Array(10), { forbidden: true }),
      ...folderList(ROOT, fixtureFiles()),
    ];
    const src = await openExportFiles(list);
    expect(src.files.size).toBe(5);
    expect(src.files.has("Profile.csv")).toBe(false);
  });

  test("openExportFiles: oversized entry rejected by size before read", async () => {
    const list = [
      ...folderList(ROOT, fixtureFiles()).filter((f) => f.name !== "messages.csv"),
      fakeFile(`${ROOT}/messages.csv`, "x", { forbidden: true, size: MAX_ENTRY_BYTES + 1 }),
    ];
    await expect(openExportFiles(list)).rejects.toThrow(/size limit/);
  });

  test("openExportFiles: depth > 2 ignored; top-level wins over subfolder duplicate", async () => {
    const files = fixtureFiles();
    const top = files.get("Connections.csv") as string;
    const list = [
      // Listed first, but deeper: the top-level copy must win.
      fakeFile(`${ROOT}/Network/Connections.csv`, "sub", { forbidden: true }),
      fakeFile(`${ROOT}/a/b/messages.csv`, "too deep", { forbidden: true }),
      ...folderList(ROOT, files).filter((f) => f.name !== "messages.csv"),
    ];
    const src = await openExportFiles(list);
    expect(new TextDecoder().decode(src.files.get("Connections.csv"))).toBe(top);
    expect(src.files.has("messages.csv")).toBe(false);

    // One level of subfolder is still read when there is no top-level copy.
    const sub = await openExportFiles([fakeFile(`${ROOT}/Network/Connections.csv`, "x")]);
    expect(sub.files.has("Connections.csv")).toBe(true);
  });

  test("openExportFiles: no Connections.csv throws ArchiveError", async () => {
    const list = folderList(ROOT, fixtureFiles()).filter((f) => f.name !== "Connections.csv");
    await expect(openExportFiles(list)).rejects.toBeInstanceOf(ArchiveError);
  });

  test("openExportFiles: LinkedIn's first installment is recognised by name, never read", async () => {
    const list = [
      fakeFile(`${ROOT}/Profile.csv`, "ROLODEX-SENTINEL-PROFILE", { forbidden: true }),
      fakeFile(`${ROOT}/Positions.csv`, "x", { forbidden: true }),
      fakeFile(`${ROOT}/Rich_Media.csv`, "x", { forbidden: true }),
    ];
    await expect(openExportFiles(list)).rejects.toMatchObject({ code: "FIRST_INSTALLMENT" });
  });

  test("first installment as a zip and as a folder on disk", async () => {
    const first = new Map([
      ["Profile.csv", "ROLODEX-SENTINEL-PROFILE"],
      ["Positions.csv", "x"],
      ["Skills.csv", "x"],
    ]);
    const name = "Basic_LinkedInDataExport_12-22-2026.zip.zip";
    await expect(openExport(writeZip(name, first))).rejects.toMatchObject({
      code: "FIRST_INSTALLMENT",
      message: expect.stringContaining("first part"),
    });
    const dir = join(tmpDir(), "Basic_LinkedInDataExport_12-22-2026");
    writeFolder(dir, first);
    await expect(openExport(dir)).rejects.toMatchObject({ code: "FIRST_INSTALLMENT" });

    // Without any of those names it is just an incomplete export.
    await expect(openExport(writeZip(name, new Map([["notes.txt", "x"]])))).rejects.toMatchObject({
      code: "ARCHIVE_ERROR",
    });
  });

  test("openExportFiles: non-ASCII folder name", async () => {
    const root = "Basic_LinkedInDataExport_12-15-2026 é";
    const src = await openExportFiles(folderList(root, fixtureFiles()));
    expect(src.sourceName).toBe(root);
    expect(src.exportDate).toBe("2026-12-15");
  });

  test("openExportFiles: needs a folder name or sourceName", async () => {
    const bare = [...fixtureFiles()].map(([n, b]) => fakeFile(n, b));
    await expect(openExportFiles(bare)).rejects.toBeInstanceOf(UsageError);
    const src = await openExportFiles(bare, { sourceName: ROOT });
    expect(src.files.size).toBe(5);
  });
});
