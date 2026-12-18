// Builds the web app's scripts into site/app/ (or the folder given as an argument).
// Wrangler runs this before every deploy, preview and `site:dev` (wrangler.jsonc).
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(ROOT, "site", "app"));
mkdirSync(out, { recursive: true });

const result = await Bun.build({
  entrypoints: ["main.ts", "worker.ts"].map((f) => join(ROOT, "src", "web", f)),
  outdir: out,
  target: "browser",
  naming: "[name].js",
  minify: true,
  sourcemap: "none",
  throw: false,
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

// The SQLite loader in worker.js fetches this file from beside itself.
const sqlite = dirname(Bun.resolveSync("@sqlite.org/sqlite-wasm/sqlite3.wasm", ROOT));
copyFileSync(join(sqlite, "sqlite3.wasm"), join(out, "sqlite3.wasm"));

for (const f of ["main.js", "worker.js", "sqlite3.wasm"]) {
  console.log(`${f} ${Math.round(Bun.file(join(out, f)).size / 1000)} kB`);
}
