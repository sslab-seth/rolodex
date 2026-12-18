# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Project documentation: README, architecture, privacy model, lexicon plan and roadmap.
- Importer for LinkedIn data exports (zip or folder): connections, message metadata, invitations and endorsements. Only these five files are ever read, and message and invitation text is never stored. Re-importing is a no-op, and a thin export never erases earlier employment.
- Local SQLite store (mode 0600) with dated employment history and schema migrations.
- Network queries: who-at (fuzzy company match, former employees flagged), lost-touch, where, show and stats.
- `rolodex` command-line tool with text and `--json` output.
- Website at rolodex.sethwatson.ai: a page on saving your LinkedIn export before the December 20, 2026 change, and a privacy notice. Static files only: no scripts, cookies or third-party requests.
- Deploy config for the website (`wrangler.jsonc`, Cloudflare Workers static assets with branch previews) and `docs/DEPLOY.md`.
- Core runs in the browser: SQLite WASM in OPFS, export opened from a File.

### Changed

- Website copy for after LinkedIn's December 20, 2026 change: "LinkedIn's export just got thinner. If you saved yours, keep it." Past tense throughout, and a note to keep an earlier export alongside a new one.
