import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { cleanup, tmpDir } from "./helpers";

afterEach(cleanup);

const SRC = resolve(import.meta.dir, "..", "src");
const ENTRIES = [
  "core/index.ts",
  "core/browser.ts",
  "web/worker.ts",
  "web/main.ts",
  "sample/generate.ts",
].map((f) => join(SRC, f));

// Static and type-only imports and re-exports: `from "x"`, and bare `import "x"`.
const IMPORT_RE = /\b(?:from|import)\s*["']([^"']+)["']/g;

/** Every source file reachable from the portable entry points through relative imports. */
function reachable(): Map<string, string> {
  const seen = new Map<string, string>();
  const stack = [...ENTRIES];
  while (stack.length > 0) {
    const file = stack.pop() as string;
    if (seen.has(file)) continue;
    const text = readFileSync(file, "utf8");
    seen.set(file, text);
    for (const m of text.matchAll(IMPORT_RE)) {
      const spec = m[1] as string;
      if (!spec.startsWith(".")) continue;
      const base = resolve(dirname(file), spec);
      stack.push(base.endsWith(".ts") ? base : `${base}.ts`);
    }
  }
  return seen;
}

test("portable entry points reach no Bun or Node APIs", () => {
  const files = reachable();
  const names = [...files.keys()].map((f) => relative(SRC, f)).sort();
  for (const f of [
    "core/import.ts",
    "core/queries.ts",
    "core/notes.ts",
    "core/targets.ts",
    "core/backup.ts",
    "core/archive.ts",
    "core/schema.ts",
    "core/wasm.ts",
    "core/hash.ts",
    "web/handler.ts",
    "web/files.ts",
    "web/views.ts",
  ]) {
    expect(names).toContain(f);
  }
  for (const f of ["core/bun.ts", "core/bun/sqlite.ts", "core/bun/fs.ts", "core/bun/paths.ts"]) {
    expect(names).not.toContain(f);
  }
  const offences: string[] = [];
  for (const [file, text] of files) {
    for (const bad of [/from\s*["']bun:/, /from\s*["']node:/, /import\s*["'](?:bun|node):/]) {
      if (bad.test(text)) offences.push(`${relative(SRC, file)}: ${bad.source}`);
    }
    // A global member access (`Bun.file`, `process.env`), not a sentence ending in "Bun."
    for (const bad of [/\bBun\.[A-Za-z_$]/, /\bprocess\.[A-Za-z_$]/]) {
      if (bad.test(text)) offences.push(`${relative(SRC, file)}: ${bad.source}`);
    }
  }
  expect(offences).toEqual([]);
});

test("browser entry point bundles for the browser", () => {
  const out = tmpDir();
  const r = Bun.spawnSync(
    ["bun", "build", join(SRC, "core", "browser.ts"), "--target=browser", "--outdir", out],
    { stdout: "pipe", stderr: "pipe" },
  );
  expect(r.stderr.toString()).not.toContain("error");
  expect(r.exitCode).toBe(0);
});
