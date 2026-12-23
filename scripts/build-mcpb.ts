// Builds the Claude Desktop extension, dist/rolodex.mcpb (or the path given as an argument).
// Only files written here go into it: it is packed from a clean folder, never the repo root.
//
// --site [folder] builds the download for the website instead, into site/download/ (or the
// folder given): rolodex-<version>.mcpb, the same bytes as rolodex.mcpb, and
// rolodex-<version>.mcpb.sha256 from that same build. It refuses a version that isn't a release.
//
// The packed file depends only on its contents: same files, same bytes (see reproducible-zip.ts).
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { packExtension } from "@anthropic-ai/mcpb/cli";
import { validateManifest } from "@anthropic-ai/mcpb/node";
import manifest from "../mcpb/manifest.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };
import { isReleaseVersion } from "./release-version";
import { normalizeZip } from "./reproducible-zip";

const ROOT = resolve(import.meta.dir, "..");
const site = process.argv[2] === "--site";
const siteDir = resolve(process.argv[3] ?? join(ROOT, "site", "download"));
const versioned = `rolodex-${pkg.version}.mcpb`;
const out = site
  ? join(siteDir, versioned)
  : resolve(process.argv[2] ?? join(ROOT, "dist", "rolodex.mcpb"));

if (site && !isReleaseVersion(pkg.version)) {
  console.error(
    `rolodex ${pkg.version} is not a release version; set package.json "version" like 1.0.0`,
  );
  process.exit(1);
}

// The MCP SDK ships with these compiled into its own files, so the bundler can't see them.
const INSIDE_SDK = [
  "ajv",
  "ajv-formats",
  "content-type",
  "fast-deep-equal",
  "fast-uri",
  "json-schema-traverse",
];

/** The licence text of a bundled package, from node_modules or else from mcpb/licenses. */
async function licence(name: string): Promise<string> {
  for (const file of [
    join(ROOT, "node_modules", name, "LICENSE"),
    join(ROOT, "mcpb", "licenses", `${name}.txt`),
  ]) {
    if (existsSync(file)) return (await Bun.file(file).text()).trim();
  }
  throw new Error(`no license text for ${name}; add mcpb/licenses/${name}.txt`);
}

const stage = mkdtempSync(join(tmpdir(), "rolodex-mcpb-"));
try {
  const result = await Bun.build({
    entrypoints: [join(ROOT, "src", "mcp", "main.ts")],
    outdir: join(stage, "server"),
    target: "node",
    naming: "index.js",
    minify: true,
    sourcemap: "none",
    metafile: true,
  });

  const packages = new Set(INSIDE_SDK);
  for (const input of Object.keys(result.metafile?.inputs ?? {})) {
    const name = input.match(/.*node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/)?.[1];
    if (name) packages.add(name.replace(/\\/g, "/"));
  }
  const notices: string[] = [];
  for (const name of [...packages].sort()) notices.push(`${name}\n\n${await licence(name)}\n`);
  writeFileSync(
    join(stage, "THIRD-PARTY-NOTICES.txt"),
    `Rolodex includes these packages.\n\n${notices.join(`\n${"-".repeat(72)}\n\n`)}`,
  );
  copyFileSync(join(ROOT, "LICENSE"), join(stage, "LICENSE"));
  // Tells Node that server/index.js is an ES module.
  writeFileSync(join(stage, "package.json"), '{ "type": "module" }\n');
  // The manifest's own "version" is a placeholder: package.json's version replaces it.
  const manifestPath = join(stage, "manifest.json");
  writeFileSync(
    manifestPath,
    `${JSON.stringify({ ...manifest, version: pkg.version }, null, 2)}\n`,
  );

  if (!validateManifest(manifestPath)) throw new Error("the manifest is not valid");
  mkdirSync(dirname(out), { recursive: true });
  if (site) {
    // Serve only the current version.
    for (const old of readdirSync(siteDir)) {
      if (/^rolodex(-.*)?\.mcpb(\.sha256)?$/.test(old)) rmSync(join(siteDir, old));
    }
  }
  if (!(await packExtension({ extensionPath: stage, outputPath: out, silent: true }))) {
    throw new Error("could not pack the extension");
  }
  writeFileSync(out, normalizeZip(readFileSync(out)));
  if (site) {
    const bytes = readFileSync(out);
    copyFileSync(out, join(siteDir, "rolodex.mcpb"));
    const hex = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(join(siteDir, `${versioned}.sha256`), `${hex}  ${versioned}\n`);
  }
  console.log(`${out} ${Math.round(Bun.file(out).size / 1000)} kB`);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
