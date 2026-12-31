import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };

const ROOT = join(import.meta.dir, "..");
const SITE = join(ROOT, "site");
const ORIGIN = "https://rolodex.sethwatson.ai";
const HELP_URL =
  "https://www.linkedin.com/help/linkedin/answer/a1339364/downloading-your-account-data";
const DOWNLOAD_URL = "https://www.linkedin.com/mypreferences/d/download-my-data";

type El = { tag: string; attrs: Record<string, string> };
type Page = { file: string; html: string; els: El[]; ids: Set<string>; text: string };

async function parsePage(file: string): Promise<Page> {
  const html = readFileSync(join(SITE, file), "utf8");
  const els: El[] = [];
  const ids = new Set<string>();
  let text = "";
  const rw = new HTMLRewriter()
    .on("*", {
      element(el) {
        const attrs: Record<string, string> = {};
        for (const [k, v] of el.attributes) attrs[k] = v;
        els.push({ tag: el.tagName, attrs });
        if (attrs.id) ids.add(attrs.id);
      },
    })
    .on("body", {
      text(t) {
        text += t.text;
      },
    });
  await rw.transform(new Response(html)).text();
  return { file, html, els, ids, text: text.replace(/\s+/g, " ") };
}

const htmlFiles = readdirSync(SITE).filter((f) => f.endsWith(".html"));
const pages = await Promise.all(htmlFiles.map(parsePage));
const page = (file: string): Page => {
  const p = pages.find((x) => x.file === file);
  if (!p) throw new Error(`missing ${file}`);
  return p;
};
const css = readFileSync(join(SITE, "styles.css"), "utf8");
const headers = readFileSync(join(SITE, "_headers"), "utf8");

/** Maps a site path to the file that serves it, per `html_handling: auto-trailing-slash`. */
function fileFor(path: string): string {
  const clean = path.split(/[?#]/)[0] ?? "";
  if (clean === "/" || clean === "") return "index.html";
  const rel = clean.replace(/^\//, "");
  if (existsSync(join(SITE, rel))) return rel;
  return `${rel.replace(/\/$/, "")}.html`;
}

/** The CSP set by one rule of the headers file (`/*`). */
function cspDirectives(rule: string): Map<string, string[]> {
  const lines = headers.split("\n");
  const start = lines.indexOf(rule);
  if (start < 0) throw new Error(`no rule ${rule}`);
  const end = lines.findIndex((l, i) => i > start && !/^\s+\S/.test(l));
  const line = lines
    .slice(start + 1, end < 0 ? undefined : end)
    .find((l) => l.trim().startsWith("Content-Security-Policy:"));
  if (!line) throw new Error("no CSP");
  const value = line.split(":").slice(1).join(":");
  const map = new Map<string, string[]>();
  for (const part of value.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) map.set(name, sources);
  }
  return map;
}

function luminance(hex: string): number {
  const n = hex.replace("#", "");
  const full =
    n.length === 3
      ? n
          .split("")
          .map((c) => c + c)
          .join("")
      : n;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = Number.parseInt(full.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe("site", () => {
  test("every page has lang, title, description and viewport", () => {
    expect(pages.map((p) => p.file).sort()).toEqual(["404.html", "index.html", "privacy.html"]);
    for (const p of pages) {
      expect(p.html.startsWith("<!DOCTYPE html>")).toBe(true);
      expect(p.els.find((e) => e.tag === "html")?.attrs.lang).toBe("en-US");
      expect(p.els.some((e) => e.tag === "title")).toBe(true);
      const meta = (name: string) =>
        p.els.find((e) => e.tag === "meta" && e.attrs.name === name)?.attrs.content ?? "";
      expect(meta("description").length).toBeGreaterThan(10);
      expect(meta("viewport")).toContain("width=device-width");
    }
  });

  test("no scripts, inline styles or style blocks", () => {
    for (const p of pages) {
      expect(p.els.filter((e) => e.tag === "script" || e.tag === "style")).toEqual([]);
      expect(p.els.filter((e) => "style" in e.attrs)).toEqual([]);
      expect(p.els.filter((e) => Object.keys(e.attrs).some((k) => k.startsWith("on")))).toEqual([]);
    }
  });

  test("internal links and assets resolve to files", () => {
    for (const p of pages) {
      for (const e of p.els) {
        const ref = e.attrs.href ?? e.attrs.src;
        if (!ref || /^[a-z]+:/i.test(ref)) continue;
        // Built on deploy (bun run site:build), not committed.
        if (ref.startsWith("/download/")) continue;
        if (ref.startsWith("#")) {
          expect(p.ids.has(ref.slice(1)), `${p.file} ${ref}`).toBe(true);
          continue;
        }
        const file = fileFor(ref.startsWith("/") ? ref : `/${ref}`);
        expect(existsSync(join(SITE, file)), `${p.file} ${ref}`).toBe(true);
      }
    }
  });

  test("no third-party resources are loaded", () => {
    for (const p of pages) {
      for (const e of p.els) {
        const ref =
          (e.tag === "link" && e.attrs.rel !== "canonical" ? e.attrs.href : undefined) ??
          e.attrs.src;
        if (!ref) continue;
        expect(/^(https?:)?\/\//i.test(ref), `${p.file} ${ref}`).toBe(false);
      }
    }
    for (const m of css.matchAll(/url\(\s*["']?([^"')]+)/g)) {
      expect(/^(https?:)?\/\//i.test(m[1] ?? ""), m[1]).toBe(false);
    }
    expect(css).not.toContain("@import");
  });

  test("external links use https", () => {
    for (const p of pages) {
      for (const e of p.els) {
        const href = e.tag === "a" ? e.attrs.href : undefined;
        if (href && /^[a-z]+:/i.test(href)) expect(href.startsWith("https://"), href).toBe(true);
        expect(e.attrs.target).toBeUndefined();
      }
    }
  });

  test("link previews show the 1200 × 630 image (og.png)", () => {
    const png = readFileSync(join(SITE, "og.png"));
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    for (const file of ["index.html", "privacy.html", "app/index.html"]) {
      const html = readFileSync(join(SITE, file), "utf8");
      expect(html, file).toContain(`<meta property="og:image" content="${ORIGIN}/og.png">`);
      expect(html, file).toContain('<meta property="og:image:width" content="1200">');
      expect(html, file).toContain('<meta property="og:image:height" content="630">');
      expect(html, file).toContain('<meta name="twitter:card" content="summary_large_image">');
    }
  });

  test("canonical and og:url use the production origin", () => {
    for (const [file, path] of [
      ["index.html", "/"],
      ["privacy.html", "/privacy"],
    ] as const) {
      const p = page(file);
      expect(p.els.find((e) => e.tag === "link" && e.attrs.rel === "canonical")?.attrs.href).toBe(
        ORIGIN + path,
      );
      expect(
        p.els.find((e) => e.tag === "meta" && e.attrs.property === "og:url")?.attrs.content,
      ).toBe(ORIGIN + path);
    }
  });

  test("404 page is noindex and uses absolute asset paths", () => {
    const p = page("404.html");
    expect(
      p.els.find((e) => e.tag === "meta" && e.attrs.name === "robots")?.attrs.content,
    ).toContain("noindex");
    for (const e of p.els) {
      const ref = e.attrs.href ?? e.attrs.src;
      if (!ref || /^[a-z]+:/i.test(ref) || ref.startsWith("#")) continue;
      expect(ref.startsWith("/"), ref).toBe(true);
    }
    for (const p2 of pages.filter((x) => x.file !== "404.html")) {
      expect(p2.els.some((e) => e.tag === "meta" && e.attrs.name === "robots")).toBe(false);
    }
  });

  test("headers file sets CSP and security headers", () => {
    expect(headers).toMatch(/^\/\*$/m);
    for (const h of [
      "Content-Security-Policy:",
      "Referrer-Policy: strict-origin-when-cross-origin",
      "X-Content-Type-Options: nosniff",
      "Permissions-Policy:",
      "Strict-Transport-Security: max-age=31536000",
    ]) {
      expect(headers).toContain(h);
    }
    expect(headers).not.toContain("includeSubDomains");
    expect(headers).not.toContain("X-Robots-Tag");
  });

  test("downloads are always downloads, never zips", () => {
    const lines = headers.split("\n");
    const start = lines.indexOf("/download/*");
    expect(start).toBeGreaterThan(-1);
    const end = lines.findIndex((l, i) => i > start && !/^\s+\S/.test(l));
    const block = lines.slice(start + 1, end < 0 ? undefined : end).map((l) => l.trim());
    expect(block).toContain("Content-Type: application/octet-stream");
    expect(block).toContain("Content-Disposition: attachment");
    expect(headers).not.toContain("application/zip");
  });

  test("download links name the current version", () => {
    const p = page("index.html");
    const hrefs = p.els.filter((e) => e.tag === "a").map((e) => e.attrs.href);
    expect(hrefs).toContain("/download/rolodex.mcpb");
    expect(hrefs).toContain(`/download/rolodex-${pkg.version}.mcpb.sha256`);
    expect(p.text).toContain(`Version ${pkg.version}`);
  });

  test("CSP allows no scripts, forms or framing", () => {
    const d = cspDirectives("/*");
    expect(d.get("default-src")).toEqual(["'self'"]);
    expect(d.get("script-src")).toEqual(["'none'"]);
    expect(d.get("form-action")).toEqual(["'none'"]);
    expect(d.get("frame-ancestors")).toEqual(["'none'"]);
    expect(d.get("object-src")).toEqual(["'none'"]);
    expect(d.get("style-src")).toEqual(["'self'"]);
  });

  test("colour pairs meet WCAG AA", () => {
    const root = css.match(/:root\s*\{([^}]*)\}/)?.[1] ?? "";
    const tokens = new Map<string, string>();
    for (const m of root.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{3,6})\b/gi)) {
      tokens.set(m[1] ?? "", m[2] ?? "");
    }
    const t = (name: string) => {
      const v = tokens.get(name);
      if (!v) throw new Error(`missing token --${name}`);
      return v;
    };
    const pairs: [string, string][] = [
      ["ink", "paper"],
      ["ink-soft", "paper"],
      ["ink", "tint"],
      ["ink-soft", "tint"],
      ["accent", "paper"],
      ["paper", "accent"],
      ["paper", "accent-dark"],
      ["paper", "ink"],
      ["paper", "ink-soft"],
      ["error", "paper"],
      ["error", "tint"],
      ["paper", "error"],
      ["forest", "paper"],
      ["forest", "tint"],
      ["brass", "paper"],
      ["brass", "tint"],
      ["ink", "highlight"],
      ["ink-soft", "highlight"],
      ["error", "highlight"],
    ];
    for (const [fg, bg] of pairs) {
      expect(contrast(t(fg), t(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    // Control edges (WCAG 1.4.11): inputs on tint, secondary buttons on paper.
    for (const bg of ["paper", "tint"]) {
      expect(contrast(t("line-strong"), t(bg)), `line-strong on ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });

  test("fonts are self-hosted and licensed", () => {
    const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)];
    expect(faces.length).toBeGreaterThan(0);
    for (const f of faces) {
      for (const u of (f[1] ?? "").matchAll(/url\(\s*["']?([^"')]+)/g)) {
        const rel = u[1] ?? "";
        expect(rel.startsWith("fonts/"), rel).toBe(true);
        expect(existsSync(join(SITE, rel)), rel).toBe(true);
      }
    }
    for (const licence of ["PlusJakartaSans-OFL.txt", "IBMPlexMono-OFL.txt"]) {
      expect(existsSync(join(SITE, "fonts", licence)), licence).toBe(true);
    }
    expect(readdirSync(join(SITE, "fonts")).filter((f) => /roboto/i.test(f))).toEqual([]);
    expect(css).not.toMatch(/roboto/i);
  });

  test("deadline facts match LinkedIn's help page", () => {
    const p = page("index.html");
    for (const s of ["December 20, 2026", "email address", "company", "title", "72 hours"]) {
      expect(p.text, s).toContain(s);
    }
    expect(p.text).toContain("Download your data");
    expect(p.text).not.toMatch(/\b12\/20\b/);
    const hrefs = p.els.filter((e) => e.tag === "a").map((e) => e.attrs.href);
    expect(hrefs).toContain(HELP_URL);
    expect(hrefs).toContain(DOWNLOAD_URL);
  });

  test("copy says the change has happened", () => {
    for (const p of pages) {
      for (const stale of [
        "Download by",
        "before the deadline",
        "Save your LinkedIn network before",
        "If you saved yours, keep it",
      ]) {
        expect(p.html, `${p.file}: ${stale}`).not.toContain(stale);
      }
    }
    const p = page("index.html");
    expect(p.html).toContain("<h1>Your professional network, in a file you own.</h1>");
    expect(p.text).toContain("December 20, 2026");
  });

  test("home page has a missed-the-deadline path", () => {
    const p = page("index.html");
    expect(p.ids.has("missed")).toBe(true);
    const section = (open: string) => {
      const start = p.html.indexOf(open);
      expect(start, open).toBeGreaterThan(-1);
      return p.html.slice(start, p.html.indexOf("</section>", start));
    };
    const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    expect(hrefs(section('<section class="hero">'))).toContain("#missed");
    const missed = section('<section id="missed"');
    expect(hrefs(missed)).toContain("/app/");
    expect(hrefs(missed)).toContain("#steps");
    expect(missed).toContain("full archive");
  });

  test("copy claims only built features", () => {
    const p = page("index.html");
    expect(p.text).not.toMatch(/coming soon|recover|scrap(e|ing)|enrich/i);
    for (const m of p.text.matchAll(/open source/gi)) {
      expect(p.text.slice(m.index, m.index + 28)).toBe("open source from version 1.0");
    }
  });

  test("wrangler config serves only site/ with previews", () => {
    const cfg = Bun.JSONC.parse(readFileSync(join(ROOT, "wrangler.jsonc"), "utf8")) as {
      name: string;
      main?: string;
      assets: { directory: string; not_found_handling: string; html_handling: string };
      workers_dev: boolean;
      preview_urls: boolean;
      previews?: object;
      build?: { command: string };
    };
    expect(cfg.name).toBe("rolodex");
    expect(cfg.main).toBeUndefined();
    expect(cfg.build?.command).toBe("bun run site:build");
    expect(cfg.assets.directory).toBe("./site");
    expect(cfg.assets.not_found_handling).toBe("404-page");
    expect(cfg.assets.html_handling).toBe("auto-trailing-slash");
    expect(cfg.previews).toBeDefined();
    expect(cfg.workers_dev).toBe(true);
    expect(cfg.preview_urls).toBe(true);
  });
});
