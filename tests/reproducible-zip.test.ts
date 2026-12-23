// The packed extension depends only on its contents (scripts/reproducible-zip.ts).
import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { strToU8, unzipSync, type Zippable, zipSync } from "fflate";
import { normalizeZip } from "../scripts/reproducible-zip";

const ROOT = resolve(import.meta.dir, "..");
const dir = mkdtempSync(join(tmpdir(), "rolodex-repro-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const FILES: [string, string][] = [
  ["manifest.json", '{ "name": "example" }\n'],
  ["server/index.js", "console.log('hello');\n"],
  ["LICENSE", "Example licence text.\n"],
];

const zipOf = (files: [string, string][], mtime: Date, mode: number): Uint8Array => {
  const entries: Zippable = {};
  for (const [name, text] of files) {
    entries[name] = [strToU8(text), { mtime, os: 3, attrs: mode << 16 }];
  }
  return zipSync(entries, { level: 9 });
};

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

test("same contents, different times and modes, same bytes", () => {
  const a = zipOf(FILES, new Date(2026, 11, 23, 9, 30, 2), 0o100644);
  const b = zipOf([...FILES].reverse(), new Date(2025, 5, 1, 18, 4, 40), 0o100664);
  expect(sha256(a)).not.toBe(sha256(b));
  expect(sha256(normalizeZip(a))).toBe(sha256(normalizeZip(b)));
});

test("keeps every file's contents", () => {
  const zip = zipOf(FILES, new Date(), 0o100600);
  const out = unzipSync(normalizeZip(zip));
  expect(Object.keys(out).sort()).toEqual(["LICENSE", "manifest.json", "server/index.js"]);
  expect(out).toEqual(unzipSync(zip));
});

test("a changed file changes the bytes", () => {
  const time = new Date(2026, 0, 1);
  const changed = FILES.map(([n, t]): [string, string] =>
    n === "server/index.js" ? [n, t.replace("hello", "hellp")] : [n, t],
  );
  expect(sha256(normalizeZip(zipOf(changed, time, 0o100644)))).not.toBe(
    sha256(normalizeZip(zipOf(FILES, time, 0o100644))),
  );
});

test("the same in every time zone", () => {
  const zip = zipOf(FILES, new Date(), 0o100644);
  const saved = process.env.TZ;
  try {
    process.env.TZ = "UTC";
    const utc = normalizeZip(zip);
    process.env.TZ = "Pacific/Kiritimati"; // UTC+14
    expect(new Date(Date.UTC(2020, 0, 1)).getHours()).toBe(14); // Bun applies TZ at run time
    expect(sha256(normalizeZip(zip))).toBe(sha256(utc));
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});

test("the build is reproducible", async () => {
  const build = (name: string): string => {
    const out = join(dir, name);
    const built = Bun.spawnSync(["bun", join(ROOT, "scripts", "build-mcpb.ts"), out]);
    if (built.exitCode !== 0) throw new Error(built.stderr.toString());
    return sha256(readFileSync(out));
  };
  const first = build("a.mcpb");
  await Bun.sleep(2100); // zip times count in 2 s steps: past one, an unnormalized build differs
  expect(build("b.mcpb")).toBe(first);
}, 60_000);
