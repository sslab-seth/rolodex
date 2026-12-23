// The packed extension, run on real Node the way Claude Desktop runs it.
// ROLODEX_NODE picks another Node, such as the oldest one the manifest allows.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import pkg from "../package.json" with { type: "json" };
import { isReleaseVersion } from "../scripts/release-version";
import { getNote, openDb, show, stats } from "../src/core/bun";
import { fixtureFiles } from "./helpers";
import { type McpProcess, startMcp } from "./mcp-process";

const ROOT = resolve(import.meta.dir, "..");
const NODE = process.env.ROLODEX_NODE ?? "node";

let dir: string;
let files: Record<string, Uint8Array>;
let exportFile: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "rolodex-mcpb-test-"));
  const packed = join(dir, "rolodex.mcpb");
  const built = Bun.spawnSync(["bun", join(ROOT, "scripts", "build-mcpb.ts"), packed]);
  if (built.exitCode !== 0) throw new Error(built.stderr.toString());
  files = unzipSync(readFileSync(packed));
  for (const [name, bytes] of Object.entries(files)) {
    const path = join(dir, "ext", name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }
  exportFile = join(dir, "Complete_LinkedInDataExport_12-15-2026.zip");
  writeFileSync(
    exportFile,
    zipSync(Object.fromEntries([...fixtureFiles()].map(([n, text]) => [n, strToU8(text)]))),
  );
}, 60_000);
// Windows may hold the WAL files for a moment after a server exits.
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

const run = (db: string, env: Record<string, string> = {}): McpProcess =>
  startMcp([NODE, join(dir, "ext", "server", "index.js")], {
    ROLODEX_DB: db,
    ROLODEX_EXPORT: exportFile,
    ROLODEX_NOTES: "$" + "{user_config.notes_file}",
    ROLODEX_ALLOW_CHANGES: "false",
    ...env,
  });

test("holds only the expected files, with nothing from this machine", async () => {
  expect(Object.keys(files).sort()).toEqual([
    "LICENSE",
    "THIRD-PARTY-NOTICES.txt",
    "manifest.json",
    "package.json",
    "server/index.js",
  ]);
  const code = Buffer.from(files["server/index.js"] as Uint8Array).toString();
  expect(code.includes(ROOT)).toBe(false);
  // No network calls: it loads no module that could make one, and uses no global that could.
  const modules = [
    ...code.matchAll(/(?:\bfrom|\bimport|[\w$]\(import\.meta\.url\)\()\s*\(?["']([^"']+)["']/g),
  ];
  expect([...new Set(modules.map((m) => (m[1] as string).replace("node:", "")))].sort()).toEqual([
    "fs",
    "module",
    "os",
    "path",
    "process",
    "sqlite",
  ]);
  expect(/\bfetch\(|\bWebSocket\b|\bXMLHttpRequest\b|\bEventSource\b/.test(code)).toBe(false);
  const notices = Buffer.from(files["THIRD-PARTY-NOTICES.txt"] as Uint8Array).toString();
  for (const name of Object.keys(pkg.dependencies)) {
    if (name !== "@sqlite.org/sqlite-wasm") expect(notices).toContain(name);
  }
});

test.each(["2025-06-18", "2025-11-25"])(
  "answers on protocol %s",
  async (version) => {
    const path = join(dir, version, "data", "rolodex.db");
    const p = run(path);
    const init = await p.request("initialize", {
      protocolVersion: version,
      capabilities: {},
      clientInfo: { name: "test", version: "0" },
    });
    expect(init.result).toMatchObject({
      protocolVersion: version,
      serverInfo: { name: "rolodex", version: pkg.version },
    });
    p.notify("notifications/initialized");
    const { tools } = (await p.request("tools/list")).result as { tools: { name: string }[] };
    expect(tools).toHaveLength(11);
    const acme = await p.call("who_at", { company: "Acme" });
    expect(acme.total).toBe(2);
    const done = await p.end();
    expect(done.exitCode).toBe(0);
    for (const line of done.stdout.trim().split("\n")) expect(() => JSON.parse(line)).not.toThrow();
    // Windows has no POSIX modes.
    if (process.platform !== "win32") {
      expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
    }
  },
  20_000,
);

test("the manifest lists the server's tools; notes written on Node are read by Bun", async () => {
  const path = join(dir, "changes", "rolodex.db");
  const p = run(path, { ROLODEX_ALLOW_CHANGES: "true" });
  await p.initialize();
  const { tools } = (await p.request("tools/list")).result as { tools: { name: string }[] };
  const manifest = JSON.parse(Buffer.from(files["manifest.json"] as Uint8Array).toString());
  expect(manifest.version).toBe(pkg.version);
  expect(manifest.tools.map((t: { name: string }) => t.name).sort()).toEqual(
    tools.map((t) => t.name).sort(),
  );
  const { contact } = await p.call("show_contact", { query: "Chloé" });
  await p.call("add_note", { id: contact.id, text: "Parle français" });
  expect((await p.end()).exitCode).toBe(0);

  const db = openDb(path);
  try {
    expect((show(db, "Chloé") as { id: number }).id).toBe(contact.id);
    expect(getNote(db, contact.id)?.note).toBe("Parle français");
  } finally {
    db.close();
  }
}, 20_000);

test("several servers can start at once on a new database", async () => {
  const path = join(dir, "race", "rolodex.db");
  const all = Array.from({ length: 4 }, () => run(path));
  const answers = await Promise.all(
    all.map(async (p) => {
      await p.initialize();
      return p.call("who_at", { company: "Acme" });
    }),
  );
  for (const a of answers) {
    expect(a.total).toBe(2);
    expect(a.problems).toBeUndefined();
  }
  for (const p of all) expect((await p.end()).exitCode).toBe(0);
  const db = openDb(path);
  try {
    expect(stats(db).imports).toHaveLength(1);
  } finally {
    db.close();
  }
}, 30_000);

test("release builds refuse prerelease versions", () => {
  expect(isReleaseVersion("0.9.0")).toBe(true);
  expect(isReleaseVersion("1.0.0")).toBe(true);
  for (const v of ["0.1.0-dev", "1.0", "v1.0.0", "1.0.0 "]) expect(isReleaseVersion(v)).toBe(false);
});

test("the site build writes the bundle, a copy and a matching checksum", () => {
  const site = join(dir, "site-download");
  const built = Bun.spawnSync(["bun", join(ROOT, "scripts", "build-mcpb.ts"), "--site", site]);
  if (built.exitCode !== 0) throw new Error(built.stderr.toString());
  const versioned = `rolodex-${pkg.version}.mcpb`;
  expect(readdirSync(site).sort()).toEqual([versioned, `${versioned}.sha256`, "rolodex.mcpb"]);
  const bytes = readFileSync(join(site, versioned));
  expect(readFileSync(join(site, "rolodex.mcpb")).equals(bytes)).toBe(true);
  const line = readFileSync(join(site, `${versioned}.sha256`), "utf8");
  expect(line).toMatch(new RegExp(`^[0-9a-f]{64}  ${versioned.replaceAll(".", "\\.")}\n$`));
  expect(line.slice(0, 64)).toBe(createHash("sha256").update(bytes).digest("hex"));
  const manifest = JSON.parse(
    Buffer.from(unzipSync(bytes)["manifest.json"] as Uint8Array).toString(),
  );
  expect(manifest.version).toBe(pkg.version);
}, 60_000);
