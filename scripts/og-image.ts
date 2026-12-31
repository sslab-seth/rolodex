// Draws the link preview image (Open Graph) for the site: site/og.png, 1200 × 630.
//
//   node scripts/og-image.ts
//
// It renders a page made from site/styles.css and the self-hosted fonts in headless
// Chromium (Playwright, as in scripts/visual-check.ts), so the picture keeps the design
// system's paper, ink and type. Run it again when the headline or the design changes, and
// commit the PNG. Erasable TypeScript only: Node runs it.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = join(ROOT, "site");
const OUT = join(SITE, "og.png");

// The stylesheet with its fonts inlined, so the page needs no file or network access.
const css = readFileSync(join(SITE, "styles.css"), "utf8").replace(
  /url\("fonts\/([^"]+)"\)/g,
  (_, name: string) =>
    `url("data:font/woff2;base64,${readFileSync(join(SITE, "fonts", name)).toString("base64")}")`,
);

const html = `<!DOCTYPE html>
<html lang="en-US"><head><meta charset="utf-8"><style>${css}
/* No ink desk: on a wide screen the stylesheet centres the page on one. */
html, body { width: 1200px; max-width: none; height: 630px; margin: 0; overflow: hidden; background: var(--paper); }
.og { display: flex; flex-direction: column; height: 630px; background: var(--paper); }
.og-head { padding: 34px 64px 30px; border-bottom: 3px solid var(--ink); }
.og-head .wordmark { font-size: 40px; }
.og-main { flex: 1; padding: 48px 64px 0; }
.og-main .badge { font-size: 20px; padding: 6px 12px; margin: 0 0 30px; }
.og-main h1 { font-size: 78px; line-height: 1.02; max-width: 1000px; margin: 0 0 26px; }
/* Plus Jakarta Sans spaces a comma and a full stop widely; at 78px, with tight tracking, they look detached. */
.og-main h1 .p { margin-left: -0.12em; }
.og-main .sub { font-size: 28px; line-height: 1.35; max-width: 980px; margin: 0; }
.og-foot { display: flex; justify-content: space-between; padding: 22px 64px 26px;
  border-top: 3px solid var(--ink); font-family: var(--font-mono); font-weight: 500;
  font-size: 22px; color: var(--ink-soft); }
</style></head>
<body><div class="og">
  <div class="og-head"><span class="wordmark">Rolodex</span></div>
  <div class="og-main">
    <p class="badge">Works with LinkedIn's thinner export</p>
    <h1>Your professional network<span class="p">,</span> in a file you own<span class="p">.</span></h1>
    <p class="sub">Who you know, where they work and how well, on your own device. A web app, a command line and a Claude extension.</p>
  </div>
  <div class="og-foot"><span>rolodex.sethwatson.ai</span><span>Free, open source (MIT)</span></div>
</div></body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  // Nothing may spill past the frame: a long headline would be cut off in every preview.
  const overflow = await page.evaluate(() => {
    const og = document.querySelector(".og");
    return og ? og.scrollHeight > 630 || og.scrollWidth > 1200 : true;
  });
  if (overflow) throw new Error("The image's content doesn't fit in 1200 × 630.");
  await page.screenshot({ path: OUT, clip: { x: 0, y: 0, width: 1200, height: 630 } });
  console.log(`Wrote ${OUT}`);
} finally {
  await browser.close();
}
