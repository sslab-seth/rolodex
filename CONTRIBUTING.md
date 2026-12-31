# Contributing to rolodex

Thanks for your interest. Rolodex is at 1.0, and the most useful contributions right now are issues: bugs, ideas, and reports of LinkedIn export formats that rolodex doesn't handle.

## Ground rules

- **Never commit real personal data.** No real LinkedIn exports, contact lists, databases or screenshots of them, in code, tests, issues or pull requests. Tests use synthetic fixtures under `tests/fixtures/`; everything else matching `*.csv`, `*.zip` or `*.db` is ignored by git on purpose.
- **Report a new export format with structure, not content.** Share the file names and CSV header rows, with any real values replaced.
- **Keep the privacy principles.** See [docs/PRIVACY.md](docs/PRIVACY.md). Changes that store message bodies, scrape websites or send data off the machine by default won't be accepted.

## Setup

1. Install [mise](https://mise.jdx.dev/), then run `mise install` to get the pinned Bun.
2. Run `bun install`.
3. Run `bun run check` for the typecheck, lint (Biome) and tests. The tests run on `bun:sqlite`; `bun run test:wasm` (part of `check`) repeats the import and query tests on SQLite WASM. `bun run format` fixes formatting.

4. Run `bun run visual` when a page changes. It builds the app, starts `wrangler dev`, walks the main journeys in headless Chromium (Playwright under Node) at 1280 and 375px, and fails on a design rule: console errors, sideways scroll, more than one vermilion accent, fonts over budget, a missing focus ring, corners over 16px, or long IBM Plex Mono text. Screenshots and a report go to `visual-output/`. It needs Chromium (`bunx playwright install chromium`) and isn't part of `check`; the "Visual check" GitHub Actions job runs it on every push. `node scripts/visual-check.ts --url <base>` checks a running site, such as a branch preview.

Everything runs on Bun: package scripts run TypeScript and Biome as `bun --bun tsc` and `bun --bun biome`. The toolchain pins Node only to run Wrangler (`bun run site:dev`, `bun run site:check`), because `wrangler dev` doesn't work under Bun.

## Website

The website (`rolodex.sethwatson.ai`) is the static files in `site/`. Edit them, run `bun run site:dev` and open `http://127.0.0.1:8787`. Outside `/app/`, the Content Security Policy allows no scripts or inline styles, so all CSS goes in `site/styles.css`. `tests/site.test.ts` checks links, headers and colour contrast. The link preview image, `site/og.png` (1200 × 630), is drawn from the stylesheet by `bun run og:image` (headless Chromium, as for `bun run visual`): run it again when the headline or the design changes, and commit the PNG.

The web app is `src/web/` plus `site/app/`. `bun run app:build` bundles it into `site/app/` (ignored by git), and `site:dev` does that for you. Export text is untrusted: render it with text nodes (`el()` in `views.ts`), never `innerHTML`. Open `/app/#/sample/` to work with sample data. Deployment is in [docs/DEPLOY.md](docs/DEPLOY.md).

The import performance test is opt-in: `ROLODEX_PERF=1 bun test tests/perf.test.ts` (5,000 connections and 20,000 messages must import in under 10 seconds).

Hand-written fixtures live in `tests/fixtures/basic/`; larger exports come from `tests/fixtures/generate.ts`. Use `example`-style names and `linkedin.com/in/test-*` URLs only.

## Pull requests

- Keep each change focused, with tests for new behaviour.
- Describe what changed and why.
- Lexicon changes (`ai.sethwatson.rolodex.*`) need an issue first, since published record types are hard to change.

## Security

Please report vulnerabilities privately. See [SECURITY.md](SECURITY.md).
