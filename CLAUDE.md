# Rolodex: notes for working in this repo

Start with `README.md` and `docs/ARCHITECTURE.md`. Run `bun run check` before committing: it covers typecheck, lint, tests, WASM tests, and the site and extension checks.

`main` deploys to production. Push feature work to a branch first; its preview is at `https://<branch>-rolodex.tech-4c1.workers.dev/app/`.

## Core conventions

- `src/core/index.ts` is the portable API. It runs on Bun, Node and in browsers and must not import `node:*` or `bun:*` (`tests/portable.test.ts` checks).
- `SqlDatabase.transaction` is not re-entrant. Inside a transaction, write with the `put*` functions (`putNote`, `putRole`), never the `set*` ones (`setNote`, `setRole`): those open their own transaction.
- Error messages never include names, profile links, notes or any other cell value. They reach logs and AI assistants. Carry an id on the error instead (for example `PersonExistsError.contactId`), and let the interface look up what to show.
- Every table with a `contact_id` is listed in `CONTACT_TABLES` (`src/core/people.ts`). Delete and merge go through that list, so a new table must be added there.
- MCP answers are built field by field (`src/mcp/server.ts`). A field added to the core never reaches the assistant on its own, and email addresses are never sent.
- Rolodex stores outreach stages and dates, never message text. The pitch (`meta.pitch`) is the only stored text; drafts are built on demand and never stored. MCP answers never include the pitch or a draft.
- Outreach and last-in-touch days are `YYYY-MM-DD` text. The core never decides "today": each interface passes `localDay(new Date())` (`src/core/outreach.ts`), and tests pass a fixed day.
- The web app shows people, their companies and roles, notes, strength and time apart (F-230, F-231). Targets, outreach and applications live in the core, the command line and the Claude extension only: don't add web pages or requests for them. Web restores, merges and deletes still go through the core, so that data survives them, and Your data says when the file holds any.
- The last-in-touch day (`src/core/touch.ts`) is the later of the newest interaction and a hand-set day in `last_in_touch`, its own table because `putNote` drops a `contact_notes` row once strength and note are empty. Time-apart buckets (30, 90, 180, 365) are cumulative.
- The web app words errors by `code` only (`errorText`, `src/web/views.ts`). An error the page must explain needs its own code; never match on a message.
- `printTable` (`src/cli/format.ts`) cuts cells at 40 characters. Put long text (reasons, notes) on lines under the table, not in a column.
- A web request payload (`src/web/protocol.ts`) never has a field named `id`: every request already carries its own message `id`, which wins. Name it `contactId`, `targetId` and so on.
- Colours and fonts come from the Rolodex design system artifact (source in `rolodex-vault/design-system/`). A new colour token needs a contrast pair in `tests/site.test.ts`, and `app.css` uses tokens only. Vermilion (`accent`, the `.button.accent` class) marks at most one element per view. The yellow `highlight` marks where you are or what just happened (the current page, the status line), never what to do: it is never a second accent. Corners are square, structure is drawn with 2-3px `ink` borders and the hard `--shadow`, and headings are Plus Jakarta Sans at 800 (option 2, `rolodex-vault/design-brief/01-purpose-and-character.md` §3).
- In the web app, `hashchange` clears the status line. To navigate and then show a message, use `goAndSay()` (`src/web/main.ts`), not `go()` followed by `notify()`. This includes actions that can run from more than one page (download, delete): `go()` then `notify()` only works when the address doesn't change. `goAndSay` takes an optional `kind` for error lines.
- The app's navigation bar (`navBar`, F-223) is drawn by `render()` into `#nav`, never inside a view. A new page needs a `navSection` entry (the typecheck enforces it). There are no back links: don't add one to a new page. The first run is marked by `data-first-run` on `startView`'s root, which hides the bar.
- The contact page's Job history and Manage are `<details class="fold">` with the h2 in the summary (F-222). `.history` sits inside its fold so `saveRole` replaces it without closing it; Manage's parts are h3s, not `section.panel`s. The page has no primary action, so no accent; its "Last in touch" section (`.last-in-touch`) is replaced in place by `saveLastInTouch`, leaving an unsaved note alone. Phone-only and pointer-only content uses the `.pointer-coarse` and `.pointer-fine` classes, never `hidden`.

## Tests

- `freshDb()` (`tests/helpers.ts`) gives bun:sqlite, or SQLite WASM under `ROLODEX_TEST_ADAPTER=wasm`. A core test file that uses it belongs in the `test:wasm` script in `package.json`.
- Imports skip an export whose content hash they have seen. To import "again" in a core test, pass `{ ...src, sha256: "something-new" }` to `importExport`. In a CLI test, change a fixture row with `withEdit` and `writeFolder`.
- A schema bump changes the "migrates to the current version" test in `tests/db.test.ts` (version and table list); add an "upgrades a version N file" test for the old version.
- A new MCP tool changes the tool counts in `tests/mcp.test.ts`, `tests/mcp-bundle.test.ts` and `tests/cli.test.ts` (`mcp serves until stdin closes`), `mcpb/manifest.json`, and the MCP row of `docs/ARCHITECTURE.md`. A new extension tool means a version bump, which also changes `site/index.html`'s version line and checksum link (`tests/site.test.ts`).
- A new column on `contacts` breaks the "upgrades a version N file" tests in `tests/db.test.ts`, which compare `SELECT *`. Extend `withV5Columns` there.
- A thin export after a full one keeps every earlier company and title (dated history). To get a person with no title at a company, add them by hand with a company and no title.
- A new field on `RestoreResult` or `NotesBackup` breaks `toEqual` checks in `tests/backup.test.ts`, `tests/cli.test.ts` (`backup --json`), `tests/web-handler.test.ts` and `tests/web-files.test.ts`. Update all four, and bump the "refuses a newer version" test.
- Tests use synthetic data only.
- In Playwright checks, after navigating, wait for an element unique to the new page before reading the h1 or any text: the old page stays on screen until the new one renders. The visual check's accent count is the rule: a second vermilion element fails CI.
- Wait for headings with `exact: true`: a new page's h1 often contains the old one's text ("Who works at Acme?" contains "Acme"), so a loose match returns before the new page renders.
- `bun run site:build` (the deploy's build command) packs the Claude extension into `site/download/` with a SHA-256 checksum, and refuses a version that isn't plain `MAJOR.MINOR.PATCH`. Use `bun run mcpb:build` for a dev build.
- The packed extension depends only on its contents (`scripts/reproducible-zip.ts`, run after `packExtension`): fixed 2020-01-01 local time, mode 0644, sorted names. `tests/reproducible-zip.test.ts` builds twice and compares bytes, so anything that puts a time, path or machine detail into the bundle fails it.
- `tests/mcp-bundle.test.ts` and `tests/paths.test.ts` also run in GitHub Actions on macOS and Windows (`.github/workflows/extension.yml`). Don't assume POSIX paths or file modes there. Start child processes with `startMcp`, which passes the variables Node needs on Windows.
- Sample data (`generateExport`) reuses a small pool of first and last names, so most full names are shared. Pick people with a unique name when a test or sample feature needs one name to mean one person.
- Sample data has no possible duplicates. A browser check that needs them imports a fixture or adds a person by hand.
- Sample interactions (`generateExport`) have fixed dates that end in early 2026, so against today's date most sample people are 90+ or 365+ days apart. A feature that depends on recency needs a cap on its list, and a browser check shouldn't expect a spread across time-apart buckets.
- `bun run visual` (`scripts/visual-check.ts`, Playwright under Node) walks journeys 1 to 5 at 1280 and 375px and fails on a design rule: console errors, sideways scroll, accents, fonts over 100 KB, focus ring, corners over 16px, Plex Mono text over 40 characters. CI runs it on every push (`.github/workflows/visual.yml`). It isn't in `bun run check`. Locally it needs the scratch Chromium (memory note). A new page in a journey, or a new screen spec with an accent, goes into its walk. The script uses erasable TypeScript only and imports nothing from `src/` (Node runs it), except `scripts/budget.ts`.
- `tests/budget.test.ts` fails over the weight budget (design brief 02 §2; numbers in `scripts/budget.ts`, 1 KB = 1,024 bytes). `check` runs `app:build` first. Raising a budget is a deliberate edit, with the reason in the commit message.
- The visual check's accent rule scans `#view` only (`APP.scope`). The header, `#nav`, `#banner` and `#status` sit outside it: anything there that could turn vermilion needs its own scan (the `nav` rule does this for the bar).
- In a Playwright focus walk, a `date` input takes several Tab presses (month, day, year, picker) on the same element; count it once. Move the pointer off the page before reading colours: hover turns the accent `--accent-dark`.
