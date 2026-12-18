import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const SITE = join(ROOT, "site");
const html = readFileSync(join(SITE, "app", "index.html"), "utf8");
const css = readFileSync(join(SITE, "app", "app.css"), "utf8");

// Built into a temp folder, so the test doesn't touch site/app/.
let out = "";
let build: { code: number; stderr: string };
beforeAll(() => {
  out = mkdtempSync(join(tmpdir(), "rolodex-app-"));
  const r = Bun.spawnSync(["bun", join(ROOT, "scripts", "build-app.ts"), out], {
    stdout: "pipe",
    stderr: "pipe",
  });
  build = { code: r.exitCode, stderr: r.stderr.toString() };
});
afterAll(() => rmSync(out, { recursive: true, force: true }));

describe("web app files", () => {
  test("build writes main.js, worker.js and sqlite3.wasm", () => {
    expect(build).toEqual({ code: 0, stderr: "" });
    expect(readdirSync(out).sort()).toEqual(["main.js", "sqlite3.wasm", "worker.js"]);
    const wasm = readFileSync(join(out, "sqlite3.wasm"));
    expect([...wasm.subarray(0, 4)]).toEqual([0x00, 0x61, 0x73, 0x6d]);
    // The names the bundles load each other by, relative to themselves.
    expect(readFileSync(join(out, "main.js"), "utf8")).toContain("./worker.js");
    expect(readFileSync(join(out, "worker.js"), "utf8")).toContain("sqlite3.wasm");
  });

  test("bundles contain no source maps or node imports", () => {
    for (const f of ["main.js", "worker.js"]) {
      const js = readFileSync(join(out, f), "utf8");
      expect(js, f).not.toContain("sourceMappingURL");
      expect(js, f).not.toMatch(/(?:from|import|require)\s*\(?\s*["'](?:node|bun):/);
    }
  });

  test("app page has no inline scripts or styles", async () => {
    const problems: string[] = [];
    const refs: string[] = [];
    let scripts = 0;
    await new HTMLRewriter()
      .on("*", {
        element(e) {
          for (const [k] of e.attributes) {
            if (k === "style" || k.startsWith("on")) problems.push(`${e.tagName} ${k}`);
          }
          if (e.tagName === "style") problems.push("style");
          if (e.tagName === "script") {
            scripts++;
            if (!e.getAttribute("src")) problems.push("inline script");
          }
          const ref = e.getAttribute("src") ?? e.getAttribute("href");
          if (ref && e.getAttribute("rel") !== "canonical") refs.push(ref);
        },
      })
      .transform(new Response(html))
      .text();
    expect(problems).toEqual([]);
    expect(scripts).toBe(1);
    const built = ["/app/main.js"];
    for (const ref of refs.filter((r) => !r.startsWith("#") && !built.includes(r))) {
      expect(ref.startsWith("/") && !ref.startsWith("//"), ref).toBe(true);
      const file = ref === "/" ? "index.html" : ref === "/privacy" ? "privacy.html" : ref;
      expect(existsSync(join(SITE, file)), ref).toBe(true);
    }
    expect(html).toContain("<noscript>");
  });

  test("app styles use the site's colour tokens and load nothing", () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toContain("url(");
    expect(css).not.toContain("@import");
  });

  test("app CSP replaces the site CSP and allows only own scripts and WASM", () => {
    const headers = readFileSync(join(SITE, "_headers"), "utf8");
    const rule = headers.slice(headers.indexOf("\n/app/*\n") + 1).split("\n");
    expect(rule[0]).toBe("/app/*");
    // Detach first, with the space, or Cloudflare joins both policies.
    expect(rule[1]).toBe("  ! Content-Security-Policy");
    const csp = new Map(
      (rule[2] ?? "")
        .replace("  Content-Security-Policy: ", "")
        .split("; ")
        .map((d) => [d.split(" ")[0], d.split(" ").slice(1).join(" ")]),
    );
    expect(Object.fromEntries(csp)).toEqual({
      "default-src": "'none'",
      "script-src": "'self' 'wasm-unsafe-eval'",
      "worker-src": "'self'",
      "connect-src": "'self'",
      "style-src": "'self'",
      "font-src": "'self'",
      "img-src": "'self' data:",
      "object-src": "'none'",
      "form-action": "'none'",
      "frame-ancestors": "'none'",
      "base-uri": "'none'",
    });
  });

  test("web source never uses innerHTML", () => {
    const dir = join(ROOT, "src", "web");
    for (const f of readdirSync(dir)) {
      expect(readFileSync(join(dir, f), "utf8"), f).not.toMatch(
        /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/,
      );
    }
  });
});
