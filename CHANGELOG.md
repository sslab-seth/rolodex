# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Project documentation: README, architecture, privacy model, lexicon plan and roadmap.
- Importer for LinkedIn data exports (zip or folder): connections, message metadata, invitations and endorsements. Only these five files are ever read, and message and invitation text is never stored. Re-importing is a no-op, and a thin export never erases earlier employment.
- Local SQLite store (mode 0600) with dated employment history and schema migrations.
- Network queries: who-at (fuzzy company match, former employees flagged), lost-touch, where, show and stats.
- `rolodex` command-line tool with text and `--json` output.
