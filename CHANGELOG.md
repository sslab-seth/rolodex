# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- A weekly reconnect list (F-213): a few people you haven't been in touch with for 90 days or more (or ever), each with a reason to write now: they work at one of your target companies, used to work at one, moved to a new company in the last 90 days, your connection anniversary is this week, or you used to talk often. People in outreach or part of an open application are left out. `rolodex reconnect [--limit N]` and `rolodex reconnect skip|unskip <who>`, a **Reconnect this week** card on the web app's dashboard (Skip, Undo skips, Start outreach), and the Claude extension's `reconnect_list` (read-only) and `skip_reconnect` (with changes allowed). The list is worked out each time; only "skip this week" is stored, for 7 days. Database schema 9; notes file version 7 (older files still restore); the one-person file is version 4. The skip count is on Your data.
- Applications in the web app (F-212, part 2): an Applications page with the report and a form to record one, a page per application (stage, how you applied, job title, history, and people to link or unlink), an Applications section on each person's page, and the count on Your data.
- Job applications linked to people (F-212, part 1): `rolodex apply`, `rolodex application` and `rolodex applications [--report]`, and the Claude extension's `list_applications`, `add_application` and `update_application`. Each application has a company, an optional job title, a day, how you applied (referral, recruiter, network or direct, worked out from the people you link unless you say) and its stages, plus the people behind it as referrer, recruiter or contact. The report counts what each way of applying led to. Stages, dates and links only: no job description or message is stored. Database schema 8; notes file version 6 (older files still restore).
- The Claude extension can be downloaded from rolodex.sethwatson.ai, with a SHA-256 checksum (unsigned). It supports macOS and Windows.
- Project documentation: README, architecture, privacy model, lexicon plan and roadmap.
- Importer for LinkedIn data exports (zip or folder): connections, message metadata, invitations and endorsements. Only these five files are ever read, and message and invitation text is never stored. Re-importing is a no-op, and a thin export never erases earlier employment.
- Local SQLite store (mode 0600) with dated employment history and schema migrations.
- Network queries: who-at (fuzzy company match, former employees flagged), lost-touch, where, show and stats.
- `rolodex` command-line tool with text and `--json` output.
- Website at rolodex.sethwatson.ai: a page on saving your LinkedIn export before the December 20, 2026 change, and a privacy notice. Static files only: no scripts, cookies or third-party requests.
- Deploy config for the website (`wrangler.jsonc`, Cloudflare Workers static assets with branch previews) and `docs/DEPLOY.md`.
- Core runs in the browser: SQLite WASM in OPFS, export opened from a File.
- Web app at rolodex.sethwatson.ai/app/: drop in a LinkedIn export (zip or folder) to see where your connections work, who you know at a company, who you've lost touch with and each contact's history. It runs in the browser and uploads nothing. Includes sample data to try, and a button that deletes everything stored.
- Contact `id` in the `--json` output of `who-at`, `lost-touch` and `show`. Text output is unchanged.
- Target companies: list where you want to work and see the strongest path into each, in the web app and with `rolodex target`. Matches whole words, with no typo matching.
- A note and a strength (1 to 5) for each contact, in the web app and with `rolodex note` and `rolodex strength`. Until you set a strength, rolodex shows an estimate.
- Notes backup: download and restore your notes, strengths and targets as a JSON file, also with `rolodex backup` and `rolodex restore`.
- Ask Claude about your network: a Claude Desktop extension (`bun run mcpb:build`, not published yet) and `rolodex mcp` for Claude Code and other assistants. Answers go to the AI provider, without email addresses. Read-only unless you allow changes.
- A company and job title you enter for a person, with `rolodex role`, for when an export doesn't list them (LinkedIn's format since December 20, 2026). It counts as their current job in who-at, where, targets and show, which marks it "(you)", and no import ever changes it. If you enter only a title, the company from your exports stays as their current one.
- `rolodex fill`: the connections with no company, strongest relationship first, so you know who to fill in first.
- After importing an export that lists no companies, and when who-at, where or target list find nothing, the command line explains why and points to `rolodex fill`. JSON output is unchanged.
- Claude extension: `fill_in_list` (read-only) and `set_role` (with changes allowed). `network_stats` says whether your exports list companies, and who-at, where and target answers explain a thin export.
- Web app: after importing an export that lists no companies, the dashboard says what already works and links to a new **Fill in companies** page. It shows one person at a time, strongest relationship first, so you can fill in company and title with the keyboard alone. Each contact's page has a "Where they work now" form, and their job history marks your entry "You". Download my notes and Restore notes include the companies you filled in.
- Importing the first part of LinkedIn's larger archive, which has no connections, now says what it is and to use the second export LinkedIn emails, in the web app, the command line and the Claude extension. Rolodex recognises it by its file names only and still opens none of those files.
- People who aren't LinkedIn connections: `rolodex add` adds someone by hand, with an optional company, title, LinkedIn profile link and how you know them. They show in who-at, targets, show and search, but not in where, the fill-in list or the connection count. The last word is the last name; `--first` and `--last` say otherwise ("Mary Ann", "van Dijk"). Adding someone whose profile link you deleted earlier works, and says that imports still skip their LinkedIn record until you run `rolodex undelete`.
- `rolodex edit` fixes a person's name (no later import changes it), a hand-added person's link, and how you know them (also on a LinkedIn contact that got it from a merge).
- `rolodex merge` lists people who may be the same person (the same profile link, or the same name, when at least one was added by hand), previews a merge, merges only with `--yes`, and with `--not-same` stops suggesting a pair. A merge joins notes and keeps the newer strength and role.
- `rolodex delete` removes a person and everything about them, only with `--yes`. Rolodex keeps a one-way hash of their link so later imports skip them; `rolodex undelete <profile-url>` lifts it.
- `rolodex export-person`: everything rolodex holds about one person, as a JSON file (mode 0600) or on stdout.
- Claude extension: `add_person` and `edit_person` (with changes allowed). Claude can't merge or delete people.
- Web app: an **Add a person** page, also offered when a search finds no one. Each contact's page can fix their name, change a hand-added person's link and how you know them, download everything about them, and delete them after asking. **Possible duplicates** on the dashboard and on each affected contact's page open a side-by-side review: merge them, or mark them "Not the same person". Sample data allows all of this in memory. Download my notes and Restore notes count the people you added, deleted and renamed.
- Who to ask at each target company, with reasons: set the role you're after for your whole search (`rolodex search-role`, the targets page in the web app, or `set_search_role` in the Claude extension), and optionally a different one for a company (`rolodex target add --role`, `rolodex target role`, or `add_target` with a role). People are ranked by strength, then how close their title is to the role (the same role counts one step higher), then how recently you were in touch. Each person shows why: "you know them well (4 of 5, yours) · same role as the Product Manager you're after · in touch in the last year". People with no title on record are counted, with a link to fill them in. The sample data ranks for Product Manager.

- Outreach with follow-ups: record where asking each person for help stands (contacted, replied, meeting, referral, applied or closed) with `rolodex reach`, on each contact's page in the web app, or with `set_outreach_stage` in the Claude extension. "Contacted" sets a follow-up 5 business days later, which you can move or clear. `rolodex outreach --due`, the web app's Outreach page and dashboard, and `outreach_list` show who to follow up with today; target companies show each person's stage. Rolodex stores stages and dates, never messages.
- Your pitch (`rolodex pitch`, or the Outreach page) and drafts (`rolodex draft`, or **Draft a message** on a contact's page): a short message and a blurb the contact can forward, built from your pitch, the role you're after at that company and the company. Drafts are made when you ask and never stored; rolodex never sends anything. The sample data has a pitch and three people at different stages.
- Your data: a **Your data** page in the web app (`#/data`) shows what rolodex stores, where, the space the site uses, whether the browser agreed to keep it and when you last downloaded your notes, and lets a deleted person back in by profile link. `rolodex data` prints the database file's location and size, what it holds and the last backup, and `--open` opens its folder. The Claude extension's read tool `your_data` answers the same, without the file's location.
- Fill in who works at a company, in the web app (`#/fill/<company>`, from each target and company page): paste a LinkedIn search or People page, or any text that lists people, and rolodex ticks the people whose full names it already knows. Adjust the ticks in a list ranked strongest first, and save the company for all of them at once. Titles you entered are kept. What you paste isn't kept, and someone you placed at another company is never ticked for you.

### Changed

- Version 0.9.2: the Claude extension can suggest who to reconnect with this week, and skip someone for a week.
- Version 0.9.1: the Claude extension can list, record and update job applications. A new version number, so the 0.9.0 download keeps its own checksum.
- The website leads with contacts you own instead of LinkedIn's export: "A job-search network you build as you go", with a "Missed the deadline?" path for people who only have a thin export (F-208).
- "Project Rolodex" is shown as a working name: in the website and web app headers, page titles, and the Claude extension's display name ("Project Rolodex (preview)"). The `rolodex` command, data folder and file formats are unchanged.
- Version 0.9.0, the first published preview.
- On Windows, the database is now in `%LOCALAPPDATA%\rolodex`.
- Website copy for after LinkedIn's December 20, 2026 change: "LinkedIn's export just got thinner. If you saved yours, keep it." Past tense throughout, and a note to keep an earlier export alongside a new one.
- The database is now schema version 2. Existing data upgrades the first time it's opened; older versions of rolodex can't open it afterwards.
- The database is now schema version 3, which adds hand-entered roles. Existing data upgrades the first time it's opened; older versions of rolodex can't open it afterwards.
- The database is now schema version 4: a title you enter without a company keeps the company from your exports as current, instead of clearing it. Existing data upgrades the first time it's opened; older versions of rolodex can't open it afterwards.
- The notes file is now version 2 and includes roles. Version 1 files still restore; an older rolodex refuses a version 2 file.
- `show --json` also returns `role`, and each job history entry has `byYou`. `stats --json` also returns `companiesFromExports` and `companiesByYou`. `backup --json` also returns `roles`, and `restore --json` returns `rolesRestored` and `rolesKept`.
- `show --json` also returns `strength`, `estimate` and `note`. Text output is unchanged unless you've set a note or strength.
- Delete my data now warns that notes, strengths and targets can't be recovered, and offers to download them first.
- Only pages under `/app/` may run scripts; the rest of the site still allows none. Wrangler now builds the app's scripts during each deploy.
- The database is now schema version 5, which adds hand-added people, fixed names, the deletion list and dismissed merge suggestions. Existing data upgrades the first time it's opened; older versions of rolodex can't open it afterwards.
- The notes file is now version 3 and includes people you added, names you fixed, deletions (as hashes) and pairs you said are different people. Version 1 and 2 files still restore; restoring applies the deletions first. An older rolodex refuses a version 3 file.
- `show --json` also returns `firstName` and `lastName`, the name as stored.
- The database is now schema version 6, which adds a role to each target company. Existing data upgrades the first time it's opened; older versions of rolodex can't open it afterwards.
- The notes file is now version 4 and includes the role you're after, for your search and for each target. Versions 1 to 3 still restore. Restoring keeps a role you already set. An older rolodex refuses a version 4 file.
- `target list --json` also returns `role`, `rankedFor` and `noTitle` for each target, and `closeness`, `reasons` and `addedByYou` for each path. Paths are now also ordered by how recently you were in touch, before the older tie-breaks. `restore --json` also returns `rolesForTargets` and `searchRoleRestored`. The Claude extension's `list_targets` returns `rankedFor`, `noTitle`, and each person's `closeness` and `reasons`.
- Errors about the role you're after have their own codes: `ROLE_EMPTY` and `ROLE_TOO_LONG`.
- Errors about people have their own codes (`NAME_REQUIRED`, `NAME_TOO_LONG`, `NOT_A_PROFILE_LINK`, `ONLY_ADDED_BY_YOU`, `MERGE_NOT_ALLOWED`, `HOW_KNOWN_TOO_LONG`) instead of `USAGE_ERROR`. The command line still exits with 2 for them.
- `show --json` also returns `addedByYou`, `addedAt`, `howKnown` and `nameByYou`; `stats --json` also returns `addedByYou` and `deletedPeople`; import counts include `skippedDeleted`; `backup --json` also returns `added` and `deleted`, and `restore --json` returns `peopleAdded`, `peopleDeleted` and `namesRestored`. A profile link given to `show` also finds a hand-added person with that link.
- The database is now schema version 7, which adds outreach and its stage history. Existing data upgrades the first time it's opened; older versions of rolodex can't open it afterwards.
- The notes file is now version 5 and includes outreach and your pitch. Versions 1 to 4 still restore. Restoring keeps the newer outreach record, adds every stage change, and keeps a pitch you already set. An older rolodex refuses a version 5 file.
- The one-person file (`rolodex export-person`) is now version 2 and includes outreach.
- `show --json` and the web app's contact data also return `outreach`; `target list --json` returns `outreach` on each path; `backup --json` also returns `outreach`, and `restore --json` returns `outreachRestored`, `outreachKept` and `pitchRestored`. The Claude extension's `show_contact` and `list_targets` return outreach stages and dates.
- Errors about outreach have their own codes: `BAD_STAGE`, `BAD_DATE`, `PITCH_TOO_LONG` and `NO_OUTREACH`.
- Restore notes and Delete my data moved from the dashboard to the Your data page; the dashboard keeps a summary with the last backup and Download my notes. The web app's `backup` reply also returns `empty`. Rolodex records when you last made a notes file (`rolodex backup`, or a download that isn't empty).

### Fixed

- The extension download no longer changes on every deploy: the same version is the same file with the same checksum. 0.9.1's checksum changes one last time with this release.
- Download my notes said there was nothing to download for someone with only outreach, deletions, a search role or a pitch.
- Two copies of rolodex can now open a new database at the same time; one of them used to fail.
- Opening browser storage while another tab holds it can no longer delete the saved data.
- Searching by name now finds names with accented capitals: "ñandú" finds "Ñandú". SQLite only lowercased A to Z.
