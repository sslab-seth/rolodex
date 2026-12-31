// The kept visual check (F-221). Walks the pages of journeys 1 to 5 (design brief 03 §3) on
// sample data and the first run, at 1280 and 375px wide, in headless Chromium, and fails on
// the design rules a unit test can't see:
//   console errors; sideways scroll; the one accent each screen spec names (06); fonts within
//   budget (02 §2); the ink focus ring on the five main pages; corners over 16px (circles
//   exempt); IBM Plex Mono text over 40 characters; the navigation bar (F-223): present on
//   every app page but the first run, marking the right item, never the accent.
// It saves a screenshot of every page and a report to visual-output/ (gitignored).
//
//   bun run visual                 builds the app, starts `wrangler dev`, checks, stops it
//   node scripts/visual-check.ts --url https://<branch>-rolodex.<subdomain>.workers.dev
//                                  checks a running site instead (no build, no server)
//
// It runs under Node (Playwright isn't run under Bun here), so this file uses erasable
// TypeScript only and imports nothing from src/. CI runs it on every push
// (.github/workflows/visual.yml). It isn't part of `bun run check` (design brief D6: a commit
// shouldn't need a browser). The dev container has no system browser: run it with the
// scratch Chromium from the "headless Chromium" memory note (PLAYWRIGHT_BROWSERS_PATH,
// LD_LIBRARY_PATH and FONTCONFIG_FILE).
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { type Browser, type BrowserContext, chromium, devices, type Page } from "playwright";
import { BUDGET } from "./budget.ts";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "visual-output");
const PORT = 8787;
const WIDTHS = [1280, 375] as const;
const MAX_RADIUS = 16;
const MAX_MONO = 40;
const FOCUS_STOPS = 200;

// --- Report -------------------------------------------------------------------------------

const lines: string[] = [];
let failures = 0;
let where = "";

/** Records one rule's result for the page being checked (`where`). */
function check(rule: string, ok: boolean, detail = ""): void {
  const line = `${ok ? "ok  " : "FAIL"} ${where} ${rule}${detail ? `: ${detail}` : ""}`;
  lines.push(line);
  if (!ok) {
    failures++;
    console.log(line);
  }
}

function note(text: string): void {
  lines.push(`     ${where} ${text}`);
}

// --- Server -------------------------------------------------------------------------------

/** Starts `wrangler dev` on the existing build and resolves once /app/ answers. */
async function startServer(): Promise<() => void> {
  const log: string[] = [];
  const child: ChildProcess = spawn(
    "bunx",
    ["wrangler", "dev", "--ip", "127.0.0.1", "--port", String(PORT)],
    { cwd: ROOT, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout?.on("data", (d) => log.push(String(d)));
  child.stderr?.on("data", (d) => log.push(String(d)));
  const stop = () => {
    if (child.pid === undefined || child.exitCode !== null) return;
    try {
      // Negative: the whole group, so wrangler's own workerd child stops too.
      process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGTERM");
    } catch {
      // Already gone.
    }
  };
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/app/`);
      if (res.ok) return stop;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  stop();
  throw new Error(`wrangler dev didn't answer within 60s:\n${log.join("").slice(-2000)}`);
}

// --- Pages --------------------------------------------------------------------------------

interface Tab {
  page: Page;
  /** Console errors and page errors since the tab opened. */
  errors: string[];
  /** Font responses loaded by the current document: URL to byte count (promised). */
  fonts: Map<string, Promise<number>>;
  /** The document's HTML and CSS responses, for the site page's weight. */
  text: Map<string, Promise<number>>;
}

async function openTab(ctx: BrowserContext): Promise<Tab> {
  const page = await ctx.newPage();
  const tab: Tab = { page, errors: [], fonts: new Map(), text: new Map() };
  page.on("console", (m) => {
    if (m.type() === "error") tab.errors.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => tab.errors.push(`pageerror: ${e.message}`));
  page.on("dialog", (d) => void d.accept());
  page.on("request", (r) => {
    // A new document starts with no fonts; a hash change isn't a navigation request.
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) {
      tab.fonts.clear();
      tab.text.clear();
    }
  });
  page.on("response", (r) => {
    const url = r.url();
    const size = () =>
      r.body().then(
        (b) => b.length,
        () => 0,
      );
    if (url.endsWith(".woff2")) tab.fonts.set(url, size());
    const type = r.request().resourceType();
    if (type === "document" || type === "stylesheet") {
      tab.text.set(
        url,
        r.body().then(
          (b) => gzipSync(b).length,
          () => 0,
        ),
      );
    }
  });
  return tab;
}

let shotNumber = 0;
const width = (p: Page) => p.viewportSize()?.width ?? 0;
const exactH1 = (p: Page, name: string) =>
  p.getByRole("heading", { level: 1, name, exact: true }).waitFor({ timeout: 20_000 });

/** Checks the page now on screen, under `name`, and saves its screenshot. */
async function rules(
  tab: Tab,
  name: string,
  opts: {
    scope: string;
    accent?: string | null;
    fontBudget: number;
    pageBudget?: number;
    /** The bar item marked current, null for none, false for no bar (the first run). */
    nav?: string | null | false;
  },
): Promise<void> {
  const p = tab.page;
  where = `${name} ${width(p)}`;
  shotNumber++;
  // A pointer left over an accent button turns it --accent-dark (hover).
  await p.mouse.move(0, 0);
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({
    path: join(OUT, `${String(shotNumber).padStart(2, "0")}-${name}-${width(p)}.png`),
    fullPage: true,
  });

  check("console", tab.errors.length === 0, tab.errors.join(" | "));
  tab.errors.length = 0;

  const scroll = await p.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  check(
    "sideways",
    scroll.scroll <= scroll.client,
    `${scroll.scroll}px wide in ${scroll.client}px`,
  );

  const found = await accents(p, opts.scope);
  check("accent", found.length <= 1, `${found.length} accents: ${found.join(", ")}`);
  if (opts.accent !== undefined) {
    const want = opts.accent === null ? [] : [opts.accent];
    check(
      "accent",
      found.length === want.length && found.every((t, i) => t === want[i]),
      `want ${want.length ? `"${want[0]}"` : "none"}, found ${found.map((t) => `"${t}"`).join(", ") || "none"}`,
    );
  }

  if (opts.nav !== undefined) await navRule(p, opts.nav);

  const round = await corners(p);
  check("corners", round.length === 0, round.slice(0, 5).join(", "));

  const mono = await monoText(p);
  check("mono", mono.length === 0, mono.slice(0, 5).join(" | "));

  const fonts = [...tab.fonts.entries()];
  // A font served from the cache has no body to read: fetch it again to weigh it.
  const sizes = await Promise.all(
    fonts.map(async ([url, n]) => (await n) || (await p.context().request.get(url)).body()),
  ).then((all) => all.map((s) => (typeof s === "number" ? s : s.length)));
  const fontTotal = sizes.reduce((a, b) => a + b, 0);
  note(
    `fonts ${fontTotal} bytes: ${fonts.map(([u], i) => `${u.split("/").pop()} ${sizes[i]}`).join(", ") || "none"}`,
  );
  check("fonts", fontTotal <= opts.fontBudget, `${fontTotal} bytes, budget ${opts.fontBudget}`);

  if (opts.pageBudget !== undefined) {
    const text = await Promise.all(tab.text.values());
    const total = fontTotal + text.reduce((a, b) => a + b, 0);
    note(`page ${total} bytes (gzipped HTML and CSS, plus fonts)`);
    check("weight", total <= opts.pageBudget, `${total} bytes, budget ${opts.pageBudget}`);
  }
}

const APP = { scope: "#view", fontBudget: BUDGET.appFonts };
const NAV = 'nav[aria-label="Main"]';

/** The bar: there (or not), at most one current item, the one wanted, and no accent in it. */
async function navRule(p: Page, want: string | null | false): Promise<void> {
  const bars = await p.locator(NAV).count();
  if (want === false) {
    check("nav", bars === 0, `${bars} bars on a page with none`);
    return;
  }
  check("nav", bars === 1, `${bars} bars`);
  const current = await p
    .locator(`${NAV} a[aria-current]`)
    .evaluateAll((links) => links.map((a) => (a.textContent ?? "").trim()));
  const wanted = want === null ? [] : [want];
  check(
    "nav",
    current.length === wanted.length && current.every((t, i) => t === wanted[i]),
    `want ${want === null ? "none" : `"${want}"`} current, found ${current.map((t) => `"${t}"`).join(", ") || "none"}`,
  );
  const lit = await accents(p, NAV);
  check(
    "nav",
    lit.length === 0,
    `${lit.length} accents in the bar${lit.length ? `: ${lit.join(", ")}` : ""}`,
  );
}

/** Follows one of the bar's links: a hash change in the same document. */
const viaBar = (p: Page, label: string) =>
  p.locator(NAV).getByRole("link", { name: label, exact: true }).click();

// --- Rules run in the page ----------------------------------------------------------------

/** The visible text of each visible element in `scope` whose background is --accent. */
function accents(p: Page, scope: string): Promise<string[]> {
  return p.evaluate((scope) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--accent)";
    document.body.append(probe);
    const rgb = getComputedStyle(probe).color;
    probe.remove();
    const found: string[] = [];
    for (const e of document.querySelectorAll(`${scope} *`)) {
      if (!e.checkVisibility()) continue;
      if (getComputedStyle(e).backgroundColor === rgb) {
        found.push((e.textContent ?? "").trim());
      }
    }
    return found;
  }, scope);
}

/** Visible elements (and ::before/::after boxes) with a corner over the limit. */
function corners(p: Page): Promise<string[]> {
  return p.evaluate((max) => {
    const bad: string[] = [];
    const label = (e: Element) =>
      `${e.tagName.toLowerCase()}${e.className && typeof e.className === "string" ? `.${e.className.trim().split(/\s+/).join(".")}` : ""}`;
    const px = (v: string, size: number) =>
      Math.max(
        ...v.split(" ").map((part) => {
          const n = Number.parseFloat(part);
          if (Number.isNaN(n)) return 0;
          return part.endsWith("%") ? (n * size) / 100 : n;
        }),
      );
    const test = (s: CSSStyleDeclaration, w: number, h: number, name: string) => {
      const values = [
        s.borderTopLeftRadius,
        s.borderTopRightRadius,
        s.borderBottomRightRadius,
        s.borderBottomLeftRadius,
      ];
      // A true circle: 50% on a box as wide as it is tall.
      if (values.every((v) => v === "50%") && Math.abs(w - h) < 1) return;
      const r = Math.max(...values.map((v) => px(v, Math.min(w, h))));
      if (r > max) bad.push(`${name} ${r}px`);
    };
    for (const e of document.querySelectorAll("body *")) {
      if (!e.checkVisibility()) continue;
      const box = e.getBoundingClientRect();
      test(getComputedStyle(e), box.width, box.height, label(e));
      for (const pseudo of ["::before", "::after"]) {
        const s = getComputedStyle(e, pseudo);
        if (s.content === "none" || s.display === "none") continue;
        test(s, Number.parseFloat(s.width), Number.parseFloat(s.height), label(e) + pseudo);
      }
    }
    return bad;
  }, MAX_RADIUS);
}

/** Visible elements in IBM Plex Mono whose own text is over the limit. */
function monoText(p: Page): Promise<string[]> {
  return p.evaluate((max) => {
    const bad: string[] = [];
    for (const e of document.querySelectorAll("body *")) {
      if (!e.checkVisibility()) continue;
      if (!getComputedStyle(e).fontFamily.startsWith('"IBM Plex Mono"')) continue;
      const own = [...e.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? "")
        .join("")
        .replace(/\s+/g, " ")
        .trim();
      if (own.length > max) bad.push(`${e.tagName.toLowerCase()} "${own.slice(0, 50)}…"`);
    }
    return bad;
  }, MAX_MONO);
}

/**
 * Tabs through the page from the top, up to FOCUS_STOPS stops, until focus wraps or leaves
 * the document. Every stop must show a 2px solid --ink outline; an input, select or
 * textarea may show an --ink border instead (app.css sets it on :focus-visible).
 */
interface Walk {
  visualWalk: { seen: WeakSet<Element>; last: Element | null };
}

async function focusWalk(tab: Tab): Promise<void> {
  const p = tab.page;
  // Start before the first element: focus a throwaway node at the top of the body.
  await p.evaluate(() => {
    const start = document.createElement("span");
    start.id = "visual-check-start";
    start.tabIndex = -1;
    document.body.prepend(start);
    start.focus();
    (window as unknown as Walk).visualWalk = { seen: new WeakSet(), last: null };
  });
  const bad: string[] = [];
  let stops = 0;
  // A date input takes several presses (month, day, year, picker) but is one stop.
  for (let press = 0; stops < FOCUS_STOPS && press < FOCUS_STOPS * 5; press++) {
    await p.keyboard.press("Tab");
    const r = await p.evaluate(() => {
      document.getElementById("visual-check-start")?.remove();
      const w = (window as unknown as Walk).visualWalk;
      const e = document.activeElement;
      if (e !== null && e === w.last) return "same";
      if (!e || e === document.body || w.seen.has(e)) return null;
      w.seen.add(e);
      w.last = e;
      const probe = document.createElement("span");
      probe.style.color = "var(--ink)";
      document.body.append(probe);
      const ink = getComputedStyle(probe).color;
      probe.remove();
      const s = getComputedStyle(e);
      const ring = s.outlineStyle === "solid" && s.outlineWidth === "2px" && s.outlineColor === ink;
      const field = ["INPUT", "SELECT", "TEXTAREA"].includes(e.tagName) && s.borderColor === ink;
      const text = ((e.textContent ?? "") || e.getAttribute("aria-label") || e.id || "")
        .trim()
        .slice(0, 30);
      return {
        ok: ring || field,
        what: `${e.tagName.toLowerCase()} "${text}" (outline ${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor})`,
      };
    });
    if (r === null) break;
    if (r === "same") continue;
    stops++;
    if (!r.ok) bad.push(r.what);
  }
  note(`focus walk: ${stops} stops`);
  check("focus", bad.length === 0 && stops > 0, stops ? bad.slice(0, 5).join(" | ") : "no stops");
}

// --- Journeys -----------------------------------------------------------------------------

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Runs one step; an exception (a timeout, say) is a failure of that step, not the run. */
async function step(name: string, p: Page, f: () => Promise<void>): Promise<void> {
  try {
    await f();
  } catch (e) {
    where = `${name} ${width(p)}`;
    check("step", false, String(e).split("\n")[0] ?? "");
  }
}

async function walk(browser: Browser, base: string, w: number): Promise<void> {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const tab = await openTab(ctx);
  const p = tab.page;
  const app = `${base}/app/`;
  const main = w === 1280;

  // Journey 1: the site, then the first run.
  await step("site-home", p, async () => {
    await p.goto(`${base}/`);
    await exactH1(p, "Your professional network, in a file you own.");
    await rules(tab, "site-home", {
      scope: "main",
      accent: "Open rolodex",
      fontBudget: BUDGET.sitePage,
      pageBudget: BUDGET.sitePage,
    });
    if (main) await focusWalk(tab);
  });
  await step("first-run", p, async () => {
    await p.goto(app);
    await exactH1(p, "See who you know, and where");
    await rules(tab, "first-run", { ...APP, accent: "Choose zip", nav: false });
    // The drop zone is quiet `tint` until a file is over it (F-233).
    const drop = await p.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.background = "var(--tint)";
      document.body.append(probe);
      const tint = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const zone = document.querySelector(".drop");
      return { tint, zone: zone ? getComputedStyle(zone).backgroundColor : "none" };
    });
    check("drop", drop.zone === drop.tint, `drop zone ${drop.zone}, tint ${drop.tint}`);
    if (main) await focusWalk(tab);
  });

  // Journey 2: the sample's dashboard, a company, a contact.
  await step("dashboard", p, async () => {
    await p.goto(`${app}#/sample/`);
    await exactH1(p, "Your network");
    await rules(tab, "dashboard", { ...APP, accent: null, nav: "Your network" });
    const mark = await p.locator(".wordmark").getAttribute("href");
    check("wordmark", mark === "#/sample/", `href ${mark}`);
    if (main) await focusWalk(tab);
  });
  await step("company", p, async () => {
    const link = p
      .locator("#view section")
      .filter({
        has: p.getByRole("heading", { level: 2, name: "Where your connections work", exact: true }),
      })
      .locator("table a")
      .first();
    const company = (await link.innerText()).trim();
    await link.click();
    await exactH1(p, company);
    await rules(tab, "company", { ...APP, nav: null });
    if (main) await focusWalk(tab);
  });

  // Journey 3: a contact. No primary action, so no accent (F-230).
  await step("contact", p, async () => {
    let found = false;
    for (let id = 1; id <= 60 && !found; id++) {
      await p.goto(`${app}#/sample/contact/${id}`);
      await p
        .locator("#view .facts, #view h1:text-is('Contact not found')")
        .first()
        .waitFor({ timeout: 20_000 });
      found =
        (await p.locator("#view .facts").count()) > 0 &&
        (await p.locator("#view h1").innerText()).length < 30;
    }
    if (!found) throw new Error("no sample contact with a short name in ids 1 to 60");
    await rules(tab, "contact", { ...APP, accent: null, nav: null });
    if (main) {
      await focusWalk(tab);
      await p.evaluate(() => {
        for (const d of document.querySelectorAll("details.fold"))
          (d as HTMLDetailsElement).open = true;
      });
      where = `contact-folds-open ${w}`;
      await focusWalk(tab);
    }
  });

  // Journey 4: fill in companies and your data. Fill in companies isn't in the bar (the sample
  // isn't thin, so the dashboard doesn't link it either): it's opened by address, and marks
  // Your network.
  const pages: [string, string, string][] = [
    ["fill", "", "Fill in companies"],
    ["data", "Your data", "Your data"],
  ];
  for (const [name, label, h1] of pages) {
    await step(name, p, async () => {
      if (label) await viaBar(p, label);
      else await p.goto(`${app}#/sample/${name}`);
      await exactH1(p, h1);
      await rules(tab, name, { ...APP, nav: label || "Your network" });
    });
  }

  // Everyone (F-235): from Your data's link, marked Your data in the bar, no accent. Filter by a
  // company, then clear it and page on.
  await step("everyone", p, async () => {
    await p.locator("#view a", { hasText: "See everyone" }).first().click();
    await exactH1(p, "Everyone in your rolodex");
    await p.locator("#view .everyone table").waitFor();
    await rules(tab, "everyone", { ...APP, accent: null, nav: "Your data" });
    if (main) await focusWalk(tab);
    await p.locator("#everyone-filter").fill("Acme");
    await p.locator("#everyone-filter").press("Enter");
    await p.waitForURL(/#\/sample\/people\/1\/Acme$/);
    await p.getByRole("region", { name: "People matching Acme", exact: true }).waitFor();
    await p.goto(`${app}#/sample/people`);
    await p.getByRole("region", { name: "Everyone in your rolodex", exact: true }).waitFor();
    await p.locator("#view a[rel=next]").click();
    await p.locator("#view .pages p", { hasText: "Showing 101 to" }).waitFor();
    await rules(tab, "everyone-2", { ...APP, accent: null, nav: "Your data" });
  });

  // Journey 5: time apart (F-231). Dashboard, pick 90+, a person, set a date, and back: they
  // have left the 90+ list and are under 30 days (F-232). Nothing is picked when the dashboard
  // opens.
  let picked = "";
  await step("time-apart", p, async () => {
    await viaBar(p, "Your network");
    await exactH1(p, "Your network");
    const section = p.locator("#view .time-apart");
    await section.waitFor();
    const pressed = await section.locator("[aria-pressed=true]").count();
    check(
      "time-apart",
      pressed === 0 && (await section.locator("table").count()) === 0,
      `${pressed} picked on load`,
    );
    await section.locator('[data-days="90"]').click();
    await section.locator("table").waitFor();
    await rules(tab, "time-apart", { ...APP, accent: null, nav: "Your network" });
    const link = section.locator("table a").first();
    picked = (await link.getAttribute("href")) ?? "";
    const name = (await link.innerText()).trim();
    await link.click();
    await exactH1(p, name);
  });
  await step("contact-touch", p, async () => {
    if (!picked) throw new Error("no one at 90+ days in the sample");
    await p.locator("#touch-day").fill(day(-1));
    await p.locator(".touch-form button[type=submit]").click();
    await p.locator("#status").getByText("Saved:").waitFor();
    await p.locator(".last-in-touch dd", { hasText: "set by you" }).waitFor();
    await rules(tab, "contact-touch", { ...APP, accent: null, nav: null });
    await viaBar(p, "Your network");
    await exactH1(p, "Your network");
    const section = p.locator("#view .time-apart");
    await section.locator('[data-days="90"]').click();
    await section.locator("table, p:text-is('No one at 90 days or more.')").first().waitFor();
    const still = await section.locator(`a[href="${picked}"]`).count();
    check("time-apart", still === 0, `${picked} still listed at 90+ after a date was set`);
    await section.locator('[data-days="0"]').click();
    await section.locator("[data-days='0'][aria-pressed=true]").waitFor();
    await section.locator("table").waitFor();
    const recent = await section.locator(`a[href="${picked}"]`).count();
    check("time-apart", recent === 1, `${picked} not listed under 30 days after a date was set`);
    await rules(tab, "time-apart-recent", { ...APP, accent: null, nav: "Your network" });
  });

  // Journey 6: add a person, from the bar.
  await step("add", p, async () => {
    await viaBar(p, "Add a person");
    await exactH1(p, "Add a person");
    await rules(tab, "add", { ...APP, nav: "Add a person" });
  });

  await ctx.close();
}

/** Journey 1 on a touch phone: the zip only. */
async function phone(browser: Browser, base: string): Promise<void> {
  const ctx = await browser.newContext({
    ...devices["iPhone 13"],
    viewport: { width: 375, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  const tab = await openTab(ctx);
  const p = tab.page;
  await step("phone-first-run", p, async () => {
    await p.goto(`${base}/app/`);
    await exactH1(p, "See who you know, and where");
    await rules(tab, "phone-first-run", { ...APP, accent: "Choose zip", nav: false });
    check(
      "phone: Choose folder hidden",
      !(await p.getByRole("button", { name: "Choose folder" }).isVisible()),
    );
    check(
      "phone: the phone line shows",
      await p.getByText("On a phone, choose the zip LinkedIn emailed you.").isVisible(),
    );
  });
  await ctx.close();
}

// --- Main ---------------------------------------------------------------------------------

async function main(): Promise<number> {
  const at = process.argv.indexOf("--url");
  const given = at >= 0 ? process.argv[at + 1] : undefined;
  if (at >= 0 && !given) {
    console.error("Usage: node scripts/visual-check.ts [--url <base>]");
    return 2;
  }
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  const base = (given ?? `http://127.0.0.1:${PORT}`).replace(/\/+$/, "");
  let stop = () => {};
  let browser: Browser | null = null;
  try {
    if (!given) stop = await startServer();
    browser = await chromium.launch();
    for (const w of WIDTHS) await walk(browser, base, w);
    await phone(browser, base);
  } finally {
    await browser?.close();
    stop();
  }
  writeFileSync(join(OUT, "report.txt"), `${lines.join("\n")}\n`);
  const checks = lines.filter((l) => !l.startsWith(" ")).length;
  console.log(
    failures
      ? `${failures} of ${checks} checks failed. See visual-output/report.txt.`
      : `All ${checks} checks passed on ${base}. Screenshots in visual-output/.`,
  );
  return failures ? 1 : 0;
}

process.exitCode = await main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  return 1;
});
