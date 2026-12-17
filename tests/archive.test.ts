import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_ENTRY_BYTES, openExport } from "../src/core/archive";
import { ArchiveError, UsageError } from "../src/core/errors";
import { toZip, writeFolder } from "./fixtures/generate";
import { cleanup, FIXTURE_DIR, fixtureFiles, tmpDir } from "./helpers";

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
