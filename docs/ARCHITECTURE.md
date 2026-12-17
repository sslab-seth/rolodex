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
| Store | One SQLite file per user via `bun:sqlite`, created with permissions 0600. Interaction metadata only, never message bodies. |
| Queries | Who do I know at X, who have I lost touch with, where do my connections work, target-list matching, notes and relationship strength. |
| Intro logic | Builds and tracks intro requests and responses; expires them after 30 days. |
| Spaces adapter | AT Protocol OAuth sign-in, Space creation and membership, pull-based sync, optional app-level encryption. Isolated so changes to the Spaces beta touch one module. |
| Web app | Runs in the browser. The core runs client-side, with SQLite WASM stored in OPFS (the browser's private file storage), so the export is never uploaded. Served as static files by a Cloudflare Worker at rolodex.sethwatson.ai; the same build is the public demo with synthetic data. |
| CLI | Import, queries and scripting, with JSON output. |
| MCP server | stdio, read-only tools by default; write tools (such as drafting an intro) behind an explicit flag. |

## Stack

| Layer | Choice |
| --- | --- |
| Runtime | Bun |
| Language | TypeScript, strict mode |
| Storage | `bun:sqlite` |
| AT Protocol | `@atproto` packages, OAuth client, Spaces SDK |
| MCP | Official MCP TypeScript SDK |
| Tests | `bun test`, synthetic fixtures only |
| Hosting (website) | Cloudflare Workers static assets (`wrangler.jsonc`, `site/`); see [DEPLOY.md](DEPLOY.md) |

## Core modules (v0.1)

| Module | Responsibility |
| --- | --- |
| `src/core/archive.ts` | Opens a zip (any name, including `.zip.zip`) or folder in memory. Reads only five allowlisted files; caps entries at 50 MiB and the total at 200 MiB. Works out the export date and a content hash. |
| `src/core/csv.ts` | RFC 4180 parser; finds the header row after LinkedIn's preamble. Errors give file and line, never cell values. |
| `src/core/normalize.ts` | Profile URL, company name and the three LinkedIn date formats. |
| `src/core/db.ts` | Opens the SQLite file (0600, folder 0700, WAL) and runs migrations by `PRAGMA user_version`. |
| `src/core/import.ts` | Maps export rows to contacts, employment observations and interactions in one transaction. Drops free-text columns at parse time. |
| `src/core/queries.ts` | `whoAt`, `lostTouch`, `where`, `show`, `stats`. |
| `src/core/index.ts` | The public core API. Interfaces import only from here. |
| `src/cli/` | The `rolodex` command: argument parsing, text tables and JSON. |

## Schema (v1)

| Table | Holds |
| --- | --- |
| `meta` | Key/value settings, such as `self_url` (your own profile, never stored as a contact). |
| `imports` | One row per export: content hash (unique, so re-imports are no-ops), kind, export date, counts. |
| `contacts` | One row per person, keyed by normalized profile URL (`noprofile:<hash>` when the export has none). Names and email only change when a new value is non-empty. |
| `employment_observations` | One row per (contact, company, title, import), dated by the export date. Blank rows record nothing, so thin exports cannot erase history. |
| `interactions` | Message, invitation and endorsement metadata: kind, direction, time. A unique source key stops overlapping exports from double-counting. |
| `current_employment` (view) | Each contact's observation with the latest export date. |

## Key decisions

- **Offline by default, network opt-in.** Everything except the trusted circle and intros works with no account.
- **No rolodex server.** Each client syncs the Spaces it can access directly from PDS hosts. Users sign in with any AT Protocol account.
- **TypeScript.** The Spaces SDKs exist only for TypeScript and Go.
- **Browser-first web app.** Job seekers shouldn't have to install a command-line tool. The web app is static files: the import and queries run in the browser, and the data stays in browser storage. There is still no rolodex server. The CLI and MCP server keep using the same core on Bun.
