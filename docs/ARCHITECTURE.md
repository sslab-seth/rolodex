# Architecture

Rolodex is one TypeScript core on Bun with three thin interfaces. Only the Spaces adapter talks to the network, and only after the user opts in.

```mermaid
flowchart TB
  subgraph machine[Your machine]
    web[Web app<br/>Bun, localhost]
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
| Web app | Local UI on `localhost`; the same build can ship as a static demo with synthetic data. |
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

## Key decisions

- **Offline by default, network opt-in.** Everything except the trusted circle and intros works with no account.
- **No rolodex server.** Each client syncs the Spaces it can access directly from PDS hosts. Users sign in with any AT Protocol account.
- **TypeScript.** The Spaces SDKs exist only for TypeScript and Go.
