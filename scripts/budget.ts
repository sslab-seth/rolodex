// The weight budget (design brief 02 §2), shared by tests/budget.test.ts and
// scripts/visual-check.ts. Raising a number is a deliberate edit: give the reason in the
// commit message. Plain values only, so Node can import this file with type stripping.

/** 1 KB is 1,024 bytes, for every budget. */
export const KB = 1024;

export const BUDGET = {
  /** `/`: gzipped index.html and styles.css. An early warning; the visual check counts the whole page. */
  siteText: 50 * KB,
  /** `/`: the whole page, gzipped HTML and CSS plus the fonts it loads (visual check). */
  sitePage: 150 * KB,
  /** `/app/`: gzipped HTML, CSS and JS. sqlite3.wasm and fonts don't count here. */
  app: 300 * KB,
  /** Fonts loaded by one app page (visual check). */
  appFonts: 100 * KB,
};
