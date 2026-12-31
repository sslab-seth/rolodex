# rolodex

**Own your professional network, off the platform.**

Rolodex is an open-source, local-first tool for keeping your professional network yourself, not on a platform that can change the rules. It imports the contacts a platform lets you download (LinkedIn's data export first) into a private database on your own machine, lets you add the people no export lists, and lets you take it all with you again as a notes file or a spreadsheet.

Job seekers are the first use. Rolodex answers the questions that matter in a search:

- Who do I know at Acme?
- Who have I lost touch with?
- Where do my connections work now?
- Who should I ask at each company on my target list, and why?

Optional network features, built on the [AT Protocol](https://atproto.com/) and its new [Spaces](https://atproto.com/blog/the-spaces-public-beta-is-now-live) feature, let you tell a trusted circle you're looking without your employer or the public seeing, and ask a mutual contact for an introduction they can approve, decline or forward.

> **Status:** 1.0, released December 31, 2026. The web app, the command line and the Claude extension work on your own device, with no account. See the [roadmap](docs/ROADMAP.md) and the [changelog](CHANGELOG.md).

## Why

LinkedIn began as a promise that your network was yours. Today it's the platform's asset, and the data export keeps getting thinner: since December 20, 2026 it no longer includes your connections' company, title or email ([LinkedIn Help](https://www.linkedin.com/help/linkedin/answer/a1339364/downloading-your-account-data)). Your contacts shouldn't live only on a platform that can change the rules or disappear. Rolodex keeps them in one file you own, and starts from whatever export you have, thin or not: [rolodex.sethwatson.ai](https://rolodex.sethwatson.ai) shows how. Rolodex keeps a dated history of where people worked, so a thin export never erases what an earlier one told you.

## Principles

1. **You own your network.** Your data lives in your own file, or your own AT Protocol account. Never in a rolodex server.
2. **Offline by default.** Import and queries need no account and make no network calls.
3. **Metadata, not messages.** Rolodex records who and when, never what was said.
4. **Plain about privacy.** Every shared item says who can read it. See [docs/PRIVACY.md](docs/PRIVACY.md).
5. **No scraping, no feed.**

## Interfaces

| Interface | Use |
| --- | --- |
| Web app | Runs in your browser at [rolodex.sethwatson.ai/app/](https://rolodex.sethwatson.ai/app/); the export is read on your device, never uploaded. Dashboard, company views, contact detail and your own notes, with sample data to try. Time apart: how long since you were last in touch with each person (the newest message in your exports, or a day you set), in under 30 days, 30+, 90+, 180+ and 365+ day groups on the dashboard, on each person's page and on company pages. With a thin export, fill in each person's company and title by hand, one at a time, most important first, or fill in everyone you know at a company at once, by pasting from LinkedIn or ticking a list. Add people who aren't connections, fix names, merge likely duplicates after reviewing them, and delete or download everything about one person. Target companies, outreach and applications are in the command line and the Claude extension, not the web app. A Your data page: what is stored, backup, restore, delete, and letting a deleted person back in. Everyone: every person by name, filtered by name or company, and downloaded as a spreadsheet (CSV). Intro inbox planned |
| Command line | Import, queries and scripting, with JSON output |
| Claude and other AI assistants | Ask about your network in chat, through a local MCP server. Read-only by default. [Answers go to the AI provider](#use-it-with-claude) |

## Getting started

Rolodex is TypeScript on [Bun](https://bun.sh/). Tool versions are pinned in `.config/mise.toml`.

```sh
mise install     # installs the pinned Bun
bun install
bun link         # puts `rolodex` on your PATH (or run `bun src/cli/main.ts`)
```

### Get your LinkedIn export

On LinkedIn, open **Settings & Privacy > Data Privacy > Download your data** ([direct link](https://www.linkedin.com/mypreferences/d/download-my-data)) and request the larger archive. LinkedIn emails a zip named like `Complete_LinkedInDataExport_12-15-2026.zip`, usually within a day. It may send a smaller first part sooner: that one doesn't include your connections, so wait for the second email. Rolodex reads only connections, message metadata (who and when, never the text), invitations and endorsements. It never opens `Profile.csv` or any other file in the archive.

### Use it

```sh
rolodex import ~/Downloads/Complete_LinkedInDataExport_12-15-2026.zip   # zip or unpacked folder
rolodex who-at Acme                  # current and former employees, fuzzy company match
rolodex who-at Acme --current-only
rolodex lost-touch --days 180        # people you once talked to, ranked by time since
rolodex where --limit 25             # where your connections work now
rolodex show "Ada"                   # one contact: job history and interaction counts
rolodex stats                        # totals and import history
rolodex data                         # what rolodex stores, where, and the last backup
rolodex data --open                  # open the folder
rolodex target add Acme              # companies you want to work for
rolodex search-role "Product Manager"   # the job you're after: ranks who to ask
rolodex target add Hooli --role "Staff Engineer"   # a different role at one company
rolodex target role Hooli --clear    # back to the search-wide role
rolodex target list                  # who to ask at each, and why
rolodex strength "Ada Example" 4     # how well you know someone, 1 to 5
rolodex note "Ada Example" --text "Met at a meetup"
rolodex fill                         # who to fill in first: connections with no company
rolodex role "Ada Example" --company Acme --title "Staff Engineer"
rolodex add Jo Recruiter --company Hooli --how "Met at a meetup"   # someone who isn't a connection
rolodex add --first "Mary Ann" --last "van Dijk"   # when the last word isn't the last name
rolodex edit "Ada Example" --first Adelaide   # a name you fix stays fixed
rolodex merge                        # people who may be the same; merges only with --yes
rolodex delete "Ben Sample" --yes    # gone, and later imports skip them
rolodex export-person "Ada" ada.json # everything rolodex holds about one person
rolodex everyone --filter acme       # everyone by name, 100 at a time
rolodex everyone --csv people.csv    # everyone as a spreadsheet, with email addresses
rolodex reach "Ada Example" --stage contacted   # you asked Ada for help today: follow up in 5 business days
rolodex reach "Ada Example" --stage replied --on 2026-12-23
rolodex outreach --due               # who to follow up with today
rolodex pitch "I lead platform teams and want to do it at a product company."
rolodex draft "Ada Example"          # a short message and a blurb they can forward, to copy
rolodex apply Acme --title "Data Engineer" --referrer "Ada Example"   # you applied today, referred by Ada
rolodex application 1 --stage interview         # it got you an interview
rolodex applications --report        # which way of applying gets you interviews
rolodex reconnect                    # a few people worth getting back in touch with this week, and why
rolodex reconnect skip "Ben Sample"  # not this week: hidden for 7 days (unskip brings them back)
rolodex backup notes.json            # save your notes, roles, strengths, targets, the roles you're after, outreach, your pitch, applications, reconnect skips and people you added
rolodex restore notes.json
rolodex where --json                 # every command takes --json
```

The export date comes from the file name; pass `--export-date YYYY-MM-DD` if you renamed the file. Importing the same export twice changes nothing, and a later export without company or position (LinkedIn's format from December 20, 2026) never erases what an earlier one recorded.

Exports since December 20, 2026 list no company or title, so who-at, where and target companies start out empty. `rolodex import` says so, and `rolodex fill` lists the people worth filling in first, strongest relationship first. A company and title you enter with `rolodex role` is never changed by an import.

Rolodex keeps track of who you've asked for help: `rolodex reach` records a stage and its date, "contacted" sets a follow-up 5 business days later (Saturdays and Sundays skipped; change it with `--follow-up`, or `--no-follow-up`), and `rolodex outreach --due` lists who to follow up with today. `rolodex draft` builds a message from your pitch, the role you're after at that company and the company, each time you ask. Rolodex stores stages and dates, never messages, and never sends anything.

`rolodex apply` records a job application: the company, the job, the day and the people behind it (`--referrer`, `--recruiter`, `--contact`, each can repeat). How you applied (referral, recruiter, network or direct) comes from them unless you pass `--via`. `rolodex application <id> --stage interview` moves it on, and `rolodex applications --report` counts, for each way of applying, how many applications reached screening, an interview and an offer, at any point: an interview still counts if it ended in a rejection. No job description or message is stored.

`rolodex reconnect` lists up to 7 people (`--limit` up to 25) you haven't been in touch with for 90 days or more, or ever, each with a reason to write now: they work at one of your target companies, used to work at one, moved to a new company in the last 90 days, your connection anniversary falls this week, or you used to talk often. People you're already reaching out to, or who are part of an open application, aren't listed. `rolodex reconnect skip <who>` hides someone for 7 days; `unskip` brings them back. The list is worked out each time from what rolodex already holds; only the skips are stored.

You can add people who aren't LinkedIn connections, such as recruiters and people you meet at events. Rolodex never merges anyone on its own: `rolodex merge` lists likely duplicates (the same profile link or the same name), shows what a merge would do, and merges only when you add `--yes`; `--not-same` stops a pair being suggested. `rolodex delete` shows what it would remove and deletes only with `--yes`. Rolodex then remembers a one-way hash of the person's profile link, so no later import brings them back; `rolodex undelete <profile-url>` lifts it.

Until you set a strength, rolodex shows an estimate from how often and how recently you were in touch. Notes, roles, strengths and targets can't be recovered from LinkedIn, so back them up: importing an export again brings back your contacts, not your notes. The backup isn't encrypted.

The database is one SQLite file that only you can read (mode 0600): `$ROLODEX_DB` if set, else `$XDG_DATA_HOME/rolodex/rolodex.db`, else `%LOCALAPPDATA%\rolodex\rolodex.db` on Windows or `~/.local/share/rolodex/rolodex.db` elsewhere. Use `--db <path>` to pick another file for one command. Rolodex makes no network calls.

### Use it with Claude

Ask "who do I know at Acme?", "who have I lost touch with?", "who should I reconnect with this week?", "who should I fill in first?" or "what's my best way into each of my target companies?" and Claude looks it up in your own rolodex.

**Claude Desktop** (macOS and Windows). Download the extension from [rolodex.sethwatson.ai/download/rolodex.mcpb](https://rolodex.sethwatson.ai/download/rolodex.mcpb) (its SHA-256 checksum is beside it on the [home page](https://rolodex.sethwatson.ai/)), or build it with `bun run mcpb:build` (into `dist/`), then:

1. Double-click `rolodex.mcpb` to open Claude Desktop's install screen. You can also drag the file onto the Claude window, or go to **Settings > Desktop app**, click **Manage** next to **Extensions**, then **Advanced settings > Install Extension…**. Claude may warn that the file isn't signed.
2. Under **LinkedIn export**, choose the zip LinkedIn sent you. Keep its original name, which holds the export date. If you already imported it with the command line on the same computer, skip this: both use the same database file (unless you moved it with `ROLODEX_DB` or `XDG_DATA_HOME`).
3. Optional: under **Notes file**, choose the file from **Download my notes** in the web app. It is loaded once.

The web app keeps separate data in your browser, which the extension can't see; the extension and the command line share one file on your computer. Move notes between them with the notes file: **Download my notes** in the web app and the **Notes file** setting (or `rolodex restore`), or `rolodex backup` and **Restore notes** in the web app. Import the same export on both sides first.

Safari unpacks downloaded zips. If you have a folder instead, right-click it and choose **Compress**; the zip keeps the folder's name and its date.

macOS and Windows. Tested in Claude Desktop on macOS; on Windows, the extension's server is tested automatically, and Claude Desktop itself isn't tested yet. The file isn't signed yet, so Claude Desktop shows a warning when you install it. By default, Claude Desktop asks your permission before each lookup or change.

**Claude Code:** `claude mcp add rolodex -- rolodex mcp`. Other assistants can run `rolodex mcp` as a stdio server.

**Changes are off by default.** Turn on **Let Claude make changes** in the extension's settings, or run `rolodex mcp --allow-changes`, to let Claude add notes, set strengths, save a person's company and title (`set_role`), add or remove target companies, set the role you're after (`set_search_role`, or `add_target` with a role), add a person (`add_person`), fix a person's details (`edit_person`) record outreach stages (`set_outreach_stage`), record and update job applications (`add_application`, `update_application`), and skip someone on the reconnect list for a week (`skip_reconnect`). Claude can't merge or delete people: you do that in rolodex itself. Notes added this way are in the database on your computer, not in the web app. `your_data`, which is always on, says what is stored and how to back it up or delete it, with counts and sizes but never the file's location. `list_everyone`, also always on, lists everyone by name, 100 at a time at most, filtered by name or company: names, companies, titles and dates, never an email address, a note or a profile link.

**What is sent.** Rolodex itself makes no network calls, but whatever it answers becomes part of your chat and goes to the AI provider: names, employers, job titles, profile links, contact dates and strengths, plus your note about a person when that person is looked up. `your_data` sends counts, the database size and the last backup date, never the file's location. Email addresses from your export are never sent. See [docs/PRIVACY.md](docs/PRIVACY.md#using-rolodex-with-an-ai-assistant).

## Development

```sh
bun run check          # typecheck, lint, app build, tests (weight budget included), site and extension checks
bun run visual         # the main journeys in headless Chromium: design rules and screenshots (CI runs it)
bun run mcpb:build     # builds the Claude Desktop extension, dist/rolodex.mcpb
bun test --coverage
```

Tests use synthetic data only. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Docs

- [Architecture](docs/ARCHITECTURE.md)
- [Privacy model](docs/PRIVACY.md)
- [Lexicons](docs/LEXICONS.md)
- [Roadmap](docs/ROADMAP.md)

## License

[MIT](LICENSE)
