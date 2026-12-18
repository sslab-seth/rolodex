# Architecture

Rolodex is one TypeScript core on Bun with three thin interfaces. Only the Spaces adapter talks to the network, and only after the user opts in.

```mermaid
flowchart TB
  subgraph machine[Your machine]
    web[Web app<br/>browser, served as static files]
    cli[Command line<br/>scripts, JSON]
    mcp[MCP server<br/>stdio, read-only]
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
| Store | One SQLite database per user behind one storage adapter: `bun:sqlite` on a file created with permissions 0600 (CLI, MCP server), or SQLite WASM in OPFS (`opfs-sahpool`) in the browser. Interaction metadata only, never message bodies. |
| Queries | Who do I know at X, who have I lost touch with, where do my connections work, target-list matching, notes and relationship strength. |
| Intro logic | Builds and tracks intro requests and responses; expires them after 30 days. |
| Spaces adapter | AT Protocol OAuth sign-in, Space creation and membership, pull-based sync, optional app-level encryption. Isolated so changes to the Spaces beta touch one module. |
| Web app | Runs in the browser. The core runs client-side, with SQLite WASM stored in OPFS (the browser's private file storage), so the export is never uploaded. Served as static files by a Cloudflare Worker at rolodex.sethwatson.ai; the same build is the public demo with synthetic data. Plain TypeScript and DOM calls, no UI framework. |
| CLI | Import, queries and scripting, with JSON output. |
| MCP server | stdio, read-only tools by default; write tools (such as drafting an intro) behind an explicit flag. |

## Stack

| Layer | Choice |
| --- | --- |
| Runtime | Bun |
| Language | TypeScript, strict mode |
| Storage | `bun:sqlite` on Bun; SQLite WASM in OPFS (`opfs-sahpool`) in the browser, behind one storage adapter |
| AT Protocol | `@atproto` packages, OAuth client, Spaces SDK |
| MCP | Official MCP TypeScript SDK |
| Tests | `bun test`, synthetic fixtures only |
| Hosting (website) | Cloudflare Workers static assets (`wrangler.jsonc`, `site/`); see [DEPLOY.md](DEPLOY.md) |

## Core modules (v0.1)

| Module | Responsibility |
| --- | --- |
| `src/core/archive.ts` | Opens an export in memory: zip bytes, a `File`, or a dropped folder's file list (the folder on disk is in `bun/fs.ts`). Zips may have any name, including `.zip.zip`. Reads only five allowlisted files; caps entries at 50 MiB and the total at 200 MiB. Works out the export date and a content hash. |
| `src/core/csv.ts` | RFC 4180 parser; finds the header row after LinkedIn's preamble. Errors give file and line, never cell values. |
| `src/core/normalize.ts` | Profile URL, company name and the three LinkedIn date formats. |
| `src/core/sql.ts` | The storage adapter interface (`SqlDatabase`: `exec`, `get`, `all`, `run`, `transaction`, `close`). SQL names params `$name`; callers pass bare keys. |
| `src/core/schema.ts` | Migrations by `PRAGMA user_version`, shared by both drivers. |
| `src/core/hash.ts` | Synchronous SHA-256 (`@noble/hashes`), identical to `node:crypto` output. |
| `src/core/wasm.ts` | The adapter over an open SQLite WASM database (imports driver types only). |
| `src/core/import.ts` | Maps export rows to contacts, employment observations and interactions in one transaction. Drops free-text columns at parse time. |
| `src/core/queries.ts` | `whoAt`, `lostTouch`, `where`, `show`, `stats`. |
| `src/core/notes.ts` | A note and a strength (1-5) per contact, and the estimated strength (1-4) shown until the user sets one. |
| `src/core/targets.ts` | Target companies: whole-word matching (no typo matching, unlike `whoAt`) and ranked paths into each. |
| `src/core/backup.ts` | Notes, strengths and targets as versioned JSON, keyed by `profile_key`. Checks every field of a file before merging it in one transaction. |
| `src/core/index.ts` | Portable API: no Bun or Node APIs (`tests/portable.test.ts` checks). Interfaces import from `bun.ts` (CLI, MCP server) or `browser.ts` (web app). |
| `src/core/bun.ts`, `src/core/bun/` | Bun entry point: the portable API plus `openDb` (file 0600, folder 0700, WAL), `openExport(path)` and `defaultDbPath`. |
| `src/core/browser.ts` | Browser entry point: the portable API plus `openBrowserDb()` (OPFS from a dedicated Worker, in-memory fallback). |
| `src/sample/generate.ts` | Seeded generator for synthetic exports: the app's sample data, and test fixtures. |
| `src/web/` | The web app. `main.ts` (routes and state), `views.ts` (rendering, text nodes only), `files.ts` (drops and picks) and `client.ts` run on the page. `worker.ts` and `handler.ts` run the core in a dedicated Worker. `protocol.ts` types the messages between them. |
| `src/cli/` | The `rolodex` command: argument parsing, text tables and JSON. |

## Web app

- **One Worker, one queue.** The page sends typed requests and the Worker answers them in order. Only `RolodexError` messages cross back; anything else becomes `INTERNAL`. The page picks its wording by error code.
- **Two databases.** `mine` is stored in OPFS. `sample` is a separate in-memory database, filled through the real importer. The address says which one is in use (`#/...` or `#/sample/...`), because contact ids differ between them.
- **Sample edits stay in memory.** Notes and targets can be changed in the sample, but files (exports and notes files) are refused there.
- **Unsaved notes are guarded.** The note form marks itself with `data-unsaved`, and the page asks before leaving it. Background work never redraws over it.
- **Storage can be locked.** One tab at a time can open it. The app retries briefly (a reloaded page holds the lock for a moment), then asks: try again, or continue without saving. A failed open must never delete the pool, so `openBrowserDb` sets `preserveOnInitFailure`.
- **Nothing leaves the page.** The Content Security Policy for `/app/*` allows connections to this site only, and the app makes no requests beyond its own files.

## Schema (v2)

| Table | Holds |
| --- | --- |
| `meta` | Key/value settings, such as `self_url` (your own profile, never stored as a contact). |
| `imports` | One row per export: content hash (unique, so re-imports are no-ops), kind, export date, counts. |
| `contacts` | One row per person, keyed by normalized profile URL (`noprofile:<hash>` when the export has none). Names and email only change when a new value is non-empty. |
| `employment_observations` | One row per (contact, company, title, import), dated by the export date. Blank rows record nothing, so thin exports cannot erase history. |
| `interactions` | Message, invitation and endorsement metadata: kind, direction, time. A unique source key stops overlapping exports from double-counting. |
| `contact_notes` | The user's strength (1-5) and note for a contact, with the date they changed. Imports never touch it. |
| `targets` | Companies the user wants to work for, unique by normalized name. |
| `current_employment` (view) | Each contact's observation with the latest export date. |

## Ranking paths into a target

1. Strength: the user's own, or the estimate (1 with no interactions; otherwise 2, plus 1 for contact both ways, plus 1 for contact in the last 12 months). A former employee counts one lower.
2. Ties go to current employees, then the most interactions, then the latest contact.

## Key decisions

- **Notes have their own backup.** An export can rebuild contacts but never notes, strengths or targets. Restoring merges: the newer note wins, and people who aren't in the database are reported, not stored. A note cleared after the backup was made comes back.

- **Offline by default, network opt-in.** Everything except the trusted circle and intros works with no account.
- **No rolodex server.** Each client syncs the Spaces it can access directly from PDS hosts. Users sign in with any AT Protocol account.
- **TypeScript.** The Spaces SDKs exist only for TypeScript and Go.
- **Browser-first web app.** Job seekers shouldn't have to install a command-line tool. The web app is static files: the import and queries run in the browser, and the data stays in browser storage. There is still no rolodex server. The CLI and MCP server keep using the same core on Bun.
