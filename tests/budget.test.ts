// The weight budget (design brief 02 §2). `bun run check` runs `app:build` first, so the
// app bundles here are fresh. Fonts are measured by the visual check (scripts/visual-check.ts).
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BUDGET, KB } from "../scripts/budget";

const ROOT = join(import.meta.dir, "..");
const SITE = join(ROOT, "site");

const gz = (path: string) => Bun.gzipSync(readFileSync(path)).length;

/** Each file's gzip size and the total, or a message naming what's missing. */
function weigh(files: string[]): { total: number; lines: string } {
  const missing = files.filter((f) => !existsSync(join(SITE, f)));
  if (missing.length > 0) {
    throw new Error(`Missing ${missing.join(", ")}: run \`bun run app:build\` first.`);
  }
  const sizes = files.map((f) => [f, gz(join(SITE, f))] as const);
  const total = sizes.reduce((sum, [, n]) => sum + n, 0);
  const kb = (n: number) => `${(n / KB).toFixed(1)} KB`;
  const lines = sizes.map(([f, n]) => `  ${f}: ${kb(n)}`).join("\n");
  return { total, lines: `${lines}\n  total: ${kb(total)}` };
}

function within(files: string[], budget: number): void {
  const { total, lines } = weigh(files);
  if (total > budget) {
    throw new Error(`Over budget (${budget / KB} KB gzipped):\n${lines}`);
  }
  expect(total).toBeLessThanOrEqual(budget);
}

describe("weight budget", () => {
  test("/ HTML and CSS within 50 KB gzipped", () => {
    within(["index.html", "styles.css"], BUDGET.siteText);
  });

  test("/app/ HTML, CSS and JS within 300 KB gzipped", () => {
    // styles.css counts for both pages: the app loads it first.
    within(
      ["app/index.html", "styles.css", "app/app.css", "app/main.js", "app/worker.js"],
      BUDGET.app,
    );
  });
});
