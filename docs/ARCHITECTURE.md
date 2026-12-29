# Architecture

Rolodex is one TypeScript core on Bun with three thin interfaces. Only the Spaces adapter talks to the network, and only after the user opts in.

```mermaid
flowchart TB
  subgraph machine[Your machine]
    web[Web app<br/>browser, served as static files]
    cli[Command line<br/>scripts, JSON]
    mcp[MCP server<br/>stdio, read-only by default]
    core[rolodex core<br/>importer, queries, target matching, intro logic]
    db[(SQLite file, 0600<br/>contacts, history, notes)]
    adapter[Spaces adapter<br/>OAuth, sync, app encryption]
    web --> core
    cli --> core
    mcp --> core
    core --> db
    core --> adapter
  end
  subgraph net[AT Protocol network]
    pds[Your PDS<br/>circle and intro Spaces]
    cpds[Connector's PDS<br/>intro responses]
  end
  adapter --> pds
  adapter --> cpds
```

## Components

| Component | Responsibility |
| --- | --- |
| Importer | Reads a LinkedIn export (zip or folder). The profile URL is the join key across imports. Employment is stored as dated history, so a thinner export never erases an earlier role. Re-importing the same export is a no-op. |
| Store | One SQLite database per user behind one storage adapter: `bun:sqlite` (CLI) or `node:sqlite` (Claude Desktop extension) on the same file, created with permissions 0600, or SQLite WASM in OPFS (`opfs-sahpool`) in the browser. Interaction metadata only, never message bodies. |
| Queries | Who do I know at X, who have I lost touch with, where do my connections work, target-list matching, notes and relationship strength. |
| Intro logic | Builds and tracks intro requests and responses; expires them after 30 days. |
| Spaces adapter | AT Protocol OAuth sign-in, Space creation and membership, pull-based sync, optional app-level encryption. Isolated so changes to the Spaces beta touch one module. |
| Web app | Runs in the browser. The core runs client-side, with SQLite WASM stored in OPFS (the browser's private file storage), so the export is never uploaded. Served as static files by a Cloudflare Worker at rolodex.sethwatson.ai; the same build is the public demo with synthetic data. Plain TypeScript and DOM calls, no UI framework. It shows people, their companies and roles, notes, strength and time apart, and an Everyone page (F-235) that lists every person by name, filtered and paged, and downloads them as CSV; targets, outreach and applications are in the CLI and MCP server only (F-230). Every page but the first run and the error pages shows one text navigation bar, drawn by `render()` outside the view (`navBar`, `navSection`), so there are no back links. A visual check (`scripts/visual-check.ts`, `.github/workflows/visual.yml`) walks its main journeys in headless Chromium on every push and fails on a design rule (one accent, no sideways scroll, focus ring, fonts within budget). |
| CLI | Import, queries and scripting, with JSON output. |
| MCP server | stdio. Twelve read-only tools; twelve change tools behind an explicit setting. `your_data` says the web app's data is separate (F-227). Run by `rolodex mcp`, and packaged as a `.mcpb` extension for Claude Desktop. Every deploy builds it into `site/download/` (not committed) with a SHA-256 checksum, as a download on the website; the same contents always pack to the same bytes, so a version's checksum changes only when the extension does; a release build refuses a prerelease version. A GitHub Actions job runs the packed server on Node 22.13 and 24 on macOS and Windows (`.github/workflows/extension.yml`). |

## Stack

| Layer | Choice |
| --- | --- |
| Runtime | Bun |
| Language | TypeScript, strict mode |
| Storage | `bun:sqlite` on Bun; `node:sqlite` on Node (22.13 or later); SQLite WASM in OPFS (`opfs-sahpool`) in the browser, behind one storage adapter |
| AT Protocol | `@atproto` packages, OAuth client, Spaces SDK |
| MCP | Official MCP TypeScript SDK v2 over stdio, Zod 4 for tool inputs |
| Tests | `bun test`, synthetic fixtures only; Playwright (Chromium) for the visual check in CI |
| Hosting (website) | Cloudflare Workers static assets (`wrangler.jsonc`, `site/`); see [DEPLOY.md](DEPLOY.md) |

## Core modules (v0.1)

| Module | Responsibility |
| --- | --- |
| `src/core/archive.ts` | Opens an export in memory: zip bytes, a `File`, or a dropped folder's file list (the folder on disk is in `node/fs.ts`). Zips may have any name, including `.zip.zip`. Reads only five allowlisted files; caps entries at 50 MiB and the total at 200 MiB. Works out the export date and a content hash. |
| `src/core/csv.ts` | RFC 4180 parser; finds the header row after LinkedIn's preamble. Errors give file and line, never cell values. |
| `src/core/normalize.ts` | Profile URL, company name, the three LinkedIn date formats, and `nameKey` (a full name for matching: NFC, lowercased in any script, spaces collapsed, accents kept). |
| `src/core/sql.ts` | The storage adapter interface (`SqlDatabase`: `exec`, `get`, `all`, `run`, `transaction`, `close`). SQL names params `$name`; callers pass bare keys. |
| `src/core/schema.ts` | Migrations by `PRAGMA user_version`, shared by every driver. |
| `src/core/hash.ts` | Synchronous SHA-256 (`@noble/hashes`), identical to `node:crypto` output. |
| `src/core/wasm.ts` | The adapter over an open SQLite WASM database (imports driver types only). |
| `src/core/import.ts` | Maps export rows to contacts, employment observations and interactions in one transaction. Drops free-text columns at parse time. |
| `src/core/queries.ts` | `whoAt`, `lostTouch`, `where`, `show`, `stats`. Name search runs in JavaScript with `nameKey`, because SQLite's `lower()` folds only A-Z (it missed "Ñandú" for "ñandú"). A profile link finds a contact by key or by link, so a hand-added person and an export contact can both match until merged. |
| `src/core/notes.ts` | A note and a strength (1-5) per contact, and the estimated strength (1-4) shown until the user sets one. |
| `src/core/roles.ts` | The company and title the user enters for a contact (one per contact; it wins as the current job, except that a title-only role keeps the imported company, and no import changes it), and the fill-in list: connections with no company, strongest first. |
| `src/core/people.ts` | People the user adds by hand, name fixes, delete and undelete (deletions remembered as one-way hashes), merge suggestions (worked out on demand, never stored), merge, "not the same person", and the one-person record. `CONTACT_TABLES` lists every table with a `contact_id` (nine: interactions, employment observations, notes, roles, outreach and its events, application links, reconnect skips and last-in-touch days); delete and merge go through it. A merge keeps the newer outreach record and both people's stage histories, and the later of two reconnect skips and of two hand-set last-in-touch days. |
| `src/core/closeness.ts` | How close a job title is to the role the user is after: `same`, `related`, `different` or `unknown`, plus whether the title is a lead (manager, director, head, VP, chief). Word-based: accents dropped, a short synonym list ("SWE" is a software engineer, "PM" a product manager), seniority words ignored. No fuzzy matching, so every rank has a reason the user can check. |
| `src/core/targets.ts` | Target companies: whole-word matching (no typo matching, unlike `whoAt`), the role the user is after (for the whole search, or one target), and who to ask at each: ranked paths with their reasons as data (`PathReason`), which each interface words. |
| `src/core/outreach.ts` | Outreach (F-211): one record per person (stage, company, the day each stage was reached, a follow-up day) and a log of stage changes. "Contacted" sets a follow-up 5 business days later (Saturday and Sunday skipped, no holidays); later stages clear it unless one is given; "closed" always does. Days are `YYYY-MM-DD` and each interface passes the user's own `today` (`localDay`). The pitch (`meta.pitch`), and drafts built on demand from it, the role ranked for at that company and the company, never stored. |
| `src/core/applications.ts` | Job applications (F-212): company, optional job title, the day applied, how (`referral`, `recruiter`, `network`, `direct`; worked out from the people linked when created, unless given) and the stage (`applied`, `screening`, `interview`, `offer`, `accepted`, `rejected`, `withdrawn`, `no_reply`), with every stage change logged. People are linked as `referrer`, `recruiter` or `contact` (at most 20). `applicationReport` counts, per channel, the applications that reached screening, an interview and an offer at any point, from the logged stages. Never job-description or message text. |
| `src/core/reconnect.ts` | The weekly reconnect list (F-213), worked out on demand: connections and hand-added people with no interaction in 90 days (or none), each with reasons as data (`target_current`, `target_former`, `job_change`, `anniversary`, `lost_touch`, strongest first), which each interface words. Anyone in outreach, linked to an open application or skipped is left out. Ordered by the strongest reason, strength (yours, else the estimate), days since contact (never last), then name; 7 by default, at most 25. The only state is "skip this week" (`reconnect_skips`: hidden until 7 days after the skip, then ignored, never swept, so reading never writes). Days are `YYYY-MM-DD` and each interface passes `today`. A few whole-table queries and the rest in TypeScript, so 10,000 connections take well under a second. |
| `src/core/fillcompany.ts` | Filling in one company for many people (F-207, web app only). `findNamesInText` looks for the exact full names (by `nameKey`, with one kind of apostrophe) of connections and people added by hand in any pasted text: no layout, headlines or titles are read, so it needs no upkeep when LinkedIn changes its pages. A name needs at least two words, or every first name would match; a name several people share is returned apart, for the user to pick. `companyCandidates` ranks everyone with `rankRows` (`roles.ts`), and `setCompanyFor` sets the company only, keeping an entered title, in one transaction. |
| `src/core/touch.ts` | Time apart (F-231): `lastInTouch` (the later of the newest interaction's date and the hand-set day, with its source), `setLastInTouch` (refuses a day after `today`, `DAY_IN_FUTURE`) and `timeApart`: counts for the buckets, under 30 days (0, F-232; the only one that isn't cumulative) and the cumulative 30, 90, 180 and 365 days, and the people in one bucket, most recent drift first. A day after today is in no bucket. People with no known day are in no bucket. |
| `src/core/everyone.ts` | Everyone (F-235): `everyone` lists every person sorted by `nameKey` of their name, then id, filtered by name or current company (case folded, accents kept), a page at a time (1 to 200, default 100); one query plus `lastInTouchById`, sorted and filtered in TypeScript, so 10,000 people take well under half a second. `everyoneCsv` writes everyone as CSV (`toCsv` in `csv.ts`: BOM, CRLF, RFC 4180 quoting, and a leading `'` on a cell that starts with `=`, `+`, `-`, `@`, tab or CR). The web app, `rolodex everyone` and `list_everyone` share it. |
| `src/core/yourdata.ts` | What is stored (F-218): `dataSummary` counts every kind of data (active reconnect skips for the `today` it is given), with the database size (`page_count * page_size`) and the last backup; `recordBackup` keeps `meta.last_backup_at`; `formatBytes` words sizes in base 1000. Each interface adds where the data lives. |
| `src/core/backup.ts` | Notes, strengths, hand-entered roles, targets and the roles wanted (for the search and per target), hand-added people, fixed names, deletions (hashes) and not-same pairs as versioned JSON (file version 8, which adds hand-set last-in-touch days, the later day winning on restore; version 7 added reconnect skips (the later one wins on restore); version 6 added applications and the people linked to them, by key; versions 1 to 6 still restore; an application is matched by company, job title and day, and the newer one wins), keyed by `profile_key`. A role wanted is restored only where there is none. Restoring applies deletions first. Checks every field of a file before merging it in one transaction. |
| `src/core/index.ts` | Portable API: no Bun or Node APIs (`tests/portable.test.ts` checks). Interfaces add the runtime pieces from `bun.ts` (CLI), `node.ts` (Claude Desktop extension) or `browser.ts` (web app). |
| `src/core/bun.ts`, `src/core/bun/` | Bun entry point: the portable API, the `bun:sqlite` driver and the shared file code below. |
| `src/core/node.ts`, `src/core/node/` | Node entry point with the `node:sqlite` driver (`sqlite.ts`), and the file code Bun shares: `openDbFile` (file 0600, folder 0700, WAL), `openExport(path)`, notes files and `defaultDbPath` (`%LOCALAPPDATA%\rolodex` on Windows, `~/.local/share/rolodex` elsewhere). Nothing the CLI or web app loads may import `node/sqlite.ts`. |
| `src/core/browser.ts` | Browser entry point: the portable API plus `openBrowserDb()` (OPFS from a dedicated Worker, in-memory fallback). |
| `src/sample/generate.ts` | Seeded generator for synthetic exports: the app's sample data, and test fixtures. |
| `src/web/` | The web app. `main.ts` (routes and state), `views.ts` (rendering, text nodes only), `files.ts` (drops and picks) and `client.ts` run on the page. `worker.ts` and `handler.ts` run the core in a dedicated Worker. `protocol.ts` types the messages between them. |
| `src/mcp/` | The MCP server. `server.ts` (tools over an open database), `setup.ts` (settings, import and restore at startup), `stdio.ts` (serves until stdin closes) and `main.ts` (the extension's entry point on Node). `scripts/build-mcpb.ts` bundles it with `mcpb/manifest.json`. |
| `src/cli/` | The `rolodex` command: argument parsing, text tables and JSON. |

## Web app

- **One Worker, one queue.** The page sends typed requests and the Worker answers them in order. Only `RolodexError` messages cross back; anything else becomes `INTERNAL`. The page picks its wording by error code.
- **Two databases.** `mine` is stored in OPFS. `sample` is a separate in-memory database, filled through the real importer. The address says which one is in use (`#/...` or `#/sample/...`), because contact ids differ between them.
- **Sample edits stay in memory.** Notes and targets can be changed in the sample, but files (exports and notes files) are refused there.
- **Unsaved notes are guarded.** The note form marks itself with `data-unsaved`, and the page asks before leaving it. Background work never redraws over it.
- **Storage can be locked.** One tab at a time can open it. The app retries briefly (a reloaded page holds the lock for a moment), then asks: try again, or continue without saving. A failed open must never delete the pool, so `openBrowserDb` sets `preserveOnInitFailure`.
- **Your data page.** `#/data` holds backup, restore, delete and undelete; the dashboard keeps a one-line summary with the last backup and Download. It asks the browser whether it agreed to keep the data (`navigator.storage.persisted()`) and how much the site uses (`estimate()`), on the page, and leaves a line out when the browser won't say.
- **Time apart is picked, not stored.** The dashboard asks for every bucket's count; picking 30+, 90+, 180+ or 365+ asks again with `minDays` and redraws only that section. The choice isn't in the address, so the dashboard always opens with none.
- **Pasted text is dropped.** On `#/fill/<company>` the pasted text goes to the Worker in one `findNames` request, which returns contact ids only. It is never stored, logged or shown back, and errors never quote it (`PASTE_TOO_LARGE` past 200,000 characters).
- **Nothing leaves the page.** The Content Security Policy for `/app/*` allows connections to this site only, and the app makes no requests beyond its own files.

## MCP server

- **Answers are allowlists.** Each is built field by field, so a field added to the core later can't reach the AI provider by itself. Email addresses become `hasEmail`, and only `show_contact` returns a note.
- **Read-only twice.** Without the setting, the change tools aren't registered and the connection runs with `PRAGMA query_only = ON`, so a bug in a tool can't write either.
- **Every list is capped** and says how many there are in total. Without caps, one large company gave a 118 kB answer.
- **Errors are caught before the SDK sees them.** It sends the text of any thrown error to the client. Only `RolodexError` text gets through; other errors are generic, with details on stderr when `ROLODEX_DEBUG=1`.
- **It never exits over a bad file.** A server that stops only shows as "disconnected". Setup problems are kept and returned with each answer, without file paths.
- **Thin exports are explained in the answer.** When no imported export lists companies, `who_at`, `where_people_work`, `list_everyone` and `list_targets` add a problem saying so and pointing to `fill_in_list`, after any setup problems.
- **A notes file is restored once** (its hash is kept in `meta` as `mcp_notes_sha`), or every start would bring back targets the user has removed. If it names people no export has yet, it is tried again after the next import.
- **Two copies can start at once.** Both file drivers take the write lock when a transaction begins, migrations read the version again once they hold it, and the switch to WAL is retried, because SQLite's busy timeout doesn't cover it.
- **One bundled file.** `node:sqlite` is loaded when the database opens, not imported, so a Node without it can still say "update Claude Desktop".

## Schema (v10)

| Table | Holds |
| --- | --- |
| `meta` | Key/value settings, such as `self_url` (your own profile, never stored as a contact), `mcp_notes_sha`, `search_role` (the role the user is after for the whole search) `pitch` (one or two sentences about the user, for drafts), `created_at` (when the database file was made; absent in the browser) and `last_backup_at` (when a notes file was last made, by the web app when it isn't empty or by `rolodex backup`; not in the notes file, and a restore doesn't change it). |
| `imports` | One row per export: content hash (unique, so re-imports are no-ops), kind, export date, counts. |
| `contacts` | One row per person, keyed by normalized profile URL (`noprofile:<hash>` when the export has none, `person:<16 hex>` for someone the user added by hand, whose link, if any, is in `profile_url`). Names and email only change when a new value is non-empty, and names never once the user fixed them (`name_by_you_at`). `added_at` is set only for hand-added people (`is_connection = 0`), and `how_known` says how the user knows them. |
| `employment_observations` | One row per (contact, company, title, import), dated by the export date. Blank rows record nothing, so thin exports cannot erase history. |
| `interactions` | Message, invitation and endorsement metadata: kind, direction, time. A unique source key stops overlapping exports from double-counting. |
| `contact_notes` | The user's strength (1-5) and note for a contact, with the date they changed. Imports never touch it. |
| `contact_roles` | The company and title the user entered for a contact, with the date they changed. One per contact; company or title may be blank, not both. Imports never touch it. |
| `targets` | Companies the user wants to work for, unique by normalized name, with `role`: the role the user is after there, or null for the search-wide one. |
| `deleted_people` | SHA-256 of a deleted person's LinkedIn key and link (never the key itself). Imports skip a row whose key or link hash is listed; `rolodex undelete <link>` removes one. |
| `merge_dismissed` | Pairs the user said are not the same person, by `profile_key` (ids change when data is imported again). |
| `outreach` | One per contact: the stage (`contacted`, `replied`, `meeting`, `referral`, `applied`, `closed`), the company the ask is about, `started_on`, `stage_on`, `follow_up_on` and `updated_at` (newer wins on merge and restore). Never message text. |
| `outreach_events` | Each stage change: contact, stage and day, unique together, so a merge or restore can't log one twice. |
| `applications` | One per job application: company (and `company_norm`), `job_title`, `applied_on`, `channel`, `stage`, `stage_on`, `created_at` and `updated_at` (newer wins on restore). No job description or message text. |
| `application_events` | Each stage change of an application: stage and day, unique together. |
| `application_people` | Who was behind an application: contact and part (`referrer`, `recruiter`, `contact`), unique together. Deleting a person removes their links, not the application. |
| `last_in_touch` | The day the user says they were last in touch with a contact (`YYYY-MM-DD`, never after their today) and when it was set. The last-in-touch day is the later of this and the newest interaction. A merge keeps the later day. |
| `reconnect_skips` | "Skip this week" on the reconnect list: contact, `skipped_on` and `until_day` (`YYYY-MM-DD`, 7 days later). A row whose `until_day` has come is ignored, and replaced by the next skip. |
| `employment` (view) | Every job on record: the imported observations, plus the hand-entered role (`manual = 1`). Used by who-at, company matching and job history. |
| `current_employment` (view) | Each contact's current job: the hand-entered role if there is one, else the observation with the latest export date. A title-only role takes its company from that latest observation. |

## Ranking paths into a target

Each target is ranked for its own role, else the search-wide role, else none (`rankedFor` says which).

1. Score: strength (the user's own, or the estimate: 1 with no interactions; otherwise 2, plus 1 for contact both ways, plus 1 for contact in the last 12 months). A former employee counts one lower. With a role set, the same role counts one higher: for a referral the relationship matters most, so the role lifts a person by one step and otherwise breaks ties.
2. Ties go to the closer role (same, related, different, then no title on record), then the more recent contact (the last 12 months, the last 3 years, then earlier or never), then current employees, the most interactions, the latest contact, name and id.

Each path carries its reasons (strength, former, role, no title, lead, recent or last contact, added by you), never a note or an email address. People with no title on record are counted (`noTitle`) and pointed to the fill-in list, never dropped.

## Key decisions

- **Notes have their own backup.** An export can rebuild contacts but never notes, strengths or targets. Restoring merges: the newer note wins, and people who aren't in the database are reported, not stored. A note cleared after the backup was made comes back.
- **A hand-entered role always wins.** Since December 20, 2026, exports list no company or title, so the user enters them. The role lives in its own table (not `employment_observations`, whose `import_id` is required), is in the notes backup, and is the current job whatever the export dates say. A title-only role keeps the latest imported company, since entering a title says nothing about a change of employer (decided 2026-12-22, until use says otherwise). Job history still shows every imported job. "Thin" means no imported export lists a company; hand entries don't change that, so the guidance stays until a fuller export arrives.
- **Merging is suggested, then confirmed; deleting is remembered** (decided 2026-12-22). Nothing merges on its own: rolodex lists likely duplicates (same profile link, or same full name, when at least one was added by hand; two export contacts are never suggested, since the next import would recreate both), and the user confirms each merge or marks the pair "not the same person". A merge keeps the export contact, else the one added first. Deleting a person removes every row about them and stores one-way hashes of their key and link, so no later import brings them back; the link itself isn't kept. The Claude extension can add and edit people, but not merge or delete them: those need a confirmation given in rolodex itself.

- **Outreach stores stages and dates, never messages; drafts are made on demand** (decided 2026-12-22). One record per person, with the company stored on it. Every stage change is logged, so a later feature can say which channel leads to interviews. The only text kept is the user's own pitch. A draft is built from it each time and shown to copy; rolodex sends nothing, and the MCP server never returns the pitch or a draft.

- **The reconnect list is worked out, not stored** (decided 2026-12-23, F-213). A stored weekly list would go stale with the next import or target, so the list is built each time from what rolodex holds; the only state is the user's own "skip this week". A person shows only with a reason to write now, never just for being out of touch.

- **Applications count what they reached, not where they ended** (decided 2026-12-23, F-212). The report asks which way of applying leads to interviews, so an application that reached an interview and was then rejected still counts as an interview. With fewer than 5 applications in a channel the interfaces give counts, not percentages. Recording an application never changes outreach, and the outreach stage "applied" never creates an application. The Claude extension can add and update applications but not remove them.

- **Offline by default, network opt-in.** Everything except the trusted circle and intros works with no account.
- **No rolodex server.** Each client syncs the Spaces it can access directly from PDS hosts. Users sign in with any AT Protocol account.
- **TypeScript.** The Spaces SDKs exist only for TypeScript and Go.
- **Browser-first web app.** Job seekers shouldn't have to install a command-line tool. The web app is static files: the import and queries run in the browser, and the data stays in browser storage. There is still no rolodex server. The CLI uses the same core on Bun, and the Claude Desktop extension uses it on Node.
