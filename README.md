# rolodex

**Own your professional network. Turn it into warm introductions.**

Rolodex is an open-source, local-first tool for job seekers. It imports your LinkedIn data export into a private database on your own machine and answers the questions that matter in a search:

- Who do I know at Acme?
- Who have I lost touch with?
- Where do my connections work now?
- What's my strongest way into each company on my target list?

Optional network features, built on the [AT Protocol](https://atproto.com/) and its new [Spaces](https://atproto.com/blog/the-spaces-public-beta-is-now-live) feature, let you tell a trusted circle you're looking without your employer or the public seeing, and ask a mutual contact for an introduction they can approve, decline or forward.

> **Status:** pre-alpha. The design is settled; code starts with v0.1. See the [roadmap](docs/ROADMAP.md).

## Why

LinkedIn began as a promise that your network was yours. Today it's the platform's asset, and the data export keeps getting thinner: from December 20, 2026 it no longer includes your connections' company, position or email. Rolodex keeps a dated history of where people worked, so a thin export never erases what an earlier one told you.

## Principles

1. **You own your network.** Your data lives in your own file, or your own AT Protocol account. Never in a rolodex server.
2. **Offline by default.** Import and queries need no account and make no network calls.
3. **Metadata, not messages.** Rolodex records who and when, never what was said.
4. **Plain about privacy.** Every shared item says who can read it. See [docs/PRIVACY.md](docs/PRIVACY.md).
5. **No scraping, no feed.**

## Planned interfaces

| Interface | Use |
| --- | --- |
| Local web app | Dashboard, company views, contact detail and an intro inbox on `localhost` |
| Command line | Import, queries and scripting, with JSON output |
| MCP server | Ask your network questions from Claude or another AI assistant (read-only by default) |

## Development

Rolodex is TypeScript on [Bun](https://bun.sh/). Tool versions are pinned in `.config/mise.toml`.

```sh
mise install     # installs the pinned Bun
```

Build and test commands arrive with v0.1. Tests use synthetic data only. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Docs

- [Architecture](docs/ARCHITECTURE.md)
- [Privacy model](docs/PRIVACY.md)
- [Lexicons](docs/LEXICONS.md)
- [Roadmap](docs/ROADMAP.md)

## License

[MIT](LICENSE)
