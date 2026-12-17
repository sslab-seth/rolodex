# Contributing to rolodex

Thanks for your interest. Rolodex is pre-alpha, so the best contributions right now are issues: bugs, ideas, and reports of LinkedIn export formats that rolodex doesn't handle.

## Ground rules

- **Never commit real personal data.** No real LinkedIn exports, contact lists, databases or screenshots of them, in code, tests, issues or pull requests. Tests use synthetic fixtures under `tests/fixtures/`; everything else matching `*.csv`, `*.zip` or `*.db` is ignored by git on purpose.
- **Report a new export format with structure, not content.** Share the file names and CSV header rows, with any real values replaced.
- **Keep the privacy principles.** See [docs/PRIVACY.md](docs/PRIVACY.md). Changes that store message bodies, scrape websites or send data off the machine by default won't be accepted.

## Setup

1. Install [mise](https://mise.jdx.dev/), then run `mise install` to get the pinned Bun.

Build, test and lint commands will be documented here with v0.1.

## Pull requests

- Keep each change focused, with tests for new behaviour.
- Describe what changed and why.
- Lexicon changes (`ai.sethwatson.rolodex.*`) need an issue first, since published record types are hard to change.

## Security

Please report vulnerabilities privately. See [SECURITY.md](SECURITY.md).
