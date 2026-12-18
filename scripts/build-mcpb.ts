// Builds the Claude Desktop extension, dist/rolodex.mcpb (or the path given as an argument).
// Only files written here go into it: it is packed from a clean folder, never the repo root.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { packExtension } from "@anthropic-ai/mcpb/cli";
import { validateManifest } from "@anthropic-ai/mcpb/node";
import manifest from "../mcpb/manifest.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };

const ROOT = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(ROOT, "dist", "rolodex.mcpb"));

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
    const name = input.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1];
    if (name) packages.add(name);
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
  const manifestPath = join(stage, "manifest.json");
  writeFileSync(
    manifestPath,
    `${JSON.stringify({ ...manifest, version: pkg.version }, null, 2)}\n`,
  );

  if (!validateManifest(manifestPath)) throw new Error("the manifest is not valid");
  mkdirSync(dirname(out), { recursive: true });
  if (!(await packExtension({ extensionPath: stage, outputPath: out, silent: true }))) {
    throw new Error("could not pack the extension");
  }
  console.log(`${out} ${Math.round(Bun.file(out).size / 1000)} kB`);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
