# Privacy model

Rolodex keeps each piece of data at the most private tier that still lets it work.

| Tier (least to most private) | Where it lives | Holds | Who can read it |
| --- | --- | --- | --- |
| Public (later releases) | Your AT Protocol public repo | Profile, work history, job posts | Anyone |
| Trusted circle | A personal Space; rolodex is the only allowed app | Whether you're looking, role types, locations, target companies | Members you choose, your PDS host and rolodex. Not your employer, not the public. |
| Intro thread | One small Space per request | The intro request and the connector's response; the ask text can be encrypted by the app | The seeker and the connector, plus their PDS hosts unless the ask is encrypted |
| Private | A SQLite file on your machine (0600), or the browser's private storage for this site | Every contact, relationship strength, notes, target companies and the role you're after, outreach stages and dates, your pitch, job applications (company, job title, dates, stages and who was involved), who you skipped on the reconnect list this week, dated job history, interaction metadata | Only you. It stays on your machine, unless you connect an AI assistant: then the answers it asks for go to its provider ([details](#using-rolodex-with-an-ai-assistant)). |

## What rolodex never does

- Store the text of your messages. Imports keep who and when, not what was said.
- Scrape LinkedIn or any other site.
- Send data anywhere unless you turn on a network feature and sign in, or connect an AI assistant yourself.
- Run a server that holds your data.

## The web app

- The export is opened and read in your browser. Only the five files rolodex needs are read, and none of it is uploaded.
- Your network is stored in the browser's private storage for this site. It isn't encrypted, so anyone who can use your browser profile can open it.
- The **Your data** page shows what is stored, where, how much space the site uses, whether the browser agreed to keep it, and when you last downloaded your notes. It is where you download, restore and delete your data, and where you can let a deleted person back in. The date of your last download is kept in the same storage; it isn't in the notes file.
- To fill in who works at a company, you can paste text from LinkedIn. It is read in your browser to find the names of people already in rolodex, then discarded: it isn't stored, and nothing is sent to LinkedIn or anywhere else. The **Search LinkedIn** link only opens LinkedIn in a new tab.
- **Delete my data** on that page removes it. So does clearing the site's data in the browser.
- Browsers can clear a site's storage on their own; Safari may after a week of use without a visit. Keep the export file: importing it again is safe. It doesn't bring back your notes, strengths, target companies or the people you added, so download those too.

## Your notes

- Notes and strengths are about other people. They stay on your device, in the same unencrypted database as the rest.
- So do the companies and job titles you enter for people (LinkedIn exports stopped listing them on December 20, 2026). They are stored like notes, and no import changes them.
- So do the people you add by hand (recruiters, people met at events) and how you know them, and any name you fix.
- So do your outreach stages and their dates, and your pitch (one or two sentences about you). Rolodex never stores a message: a draft is built when you ask and shown for you to copy, and rolodex sends nothing.
- Job applications keep the company, the job title, how you applied, the stages and their dates, and the people you linked (referrer, recruiter or contact). Never a job description, a link to the posting, or a message.
- The weekly reconnect list is worked out each time from what is already stored, and isn't kept. Skipping someone for the week stores the day you skipped them and the day they can show again, nothing else.
- **Deleting one person** (`rolodex delete`, or **Delete** on their page in the web app, which asks first) removes everything rolodex holds about them. So that no later import brings them back, rolodex keeps a one-way hash of their LinkedIn profile address, not the address or their name. Hashes of public profile addresses can be matched by someone who guesses the address, so treat the list as "not stored in readable form", not as impossible to recover. `rolodex undelete <profile-url>` removes it.
- **Download everything about one person** (`rolodex export-person`, or the button on their page in the web app) writes a JSON file with all rolodex holds about them, including the email address from your export. It is for you, and it isn't encrypted; the command line creates it with mode 0600, and the browser saves it wherever it saves downloads.
- **Download everyone** (`rolodex everyone --csv`, or **Download everyone (CSV)** on the web app's Everyone page) writes a spreadsheet of every person: names, companies, titles, dates, your strengths, profile links and the email addresses from your export. No notes. It is for you, and it isn't encrypted; the command line creates it with mode 0600 and never overwrites a file unless you add `--yes`. A cell that starts like a spreadsheet formula gets a leading `'`, so a name can't run as a formula when you open it.
- A notes file (**Download my notes**, or `rolodex backup`) holds your notes, strengths, the companies and titles you entered, your target companies and the role you're after (for your search and for each company), the people you added and how you know them, outreach stages and dates, your pitch, your job applications and the people linked to them, who you skipped on the reconnect list, names you fixed, the hashes of people you deleted, and pairs you said are different people. It identifies people by LinkedIn profile address, or by a hash when they have none; it adds no names or email addresses beyond what you typed. It isn't encrypted, so anyone who has it can read it. The command line creates it with mode 0600.
- `rolodex data` prints where the database file is, its size, what it holds and when you last ran `rolodex backup`; `--open` opens its folder. To delete everything, remove that file and its `-wal` and `-shm` files.
- Deleting your data deletes your notes for good, unless you kept a notes file.
- Restoring treats the file as untrusted: its size and every field are checked, and a damaged file changes nothing.
- Company names and searches are part of the page address after the `#`, so they appear in your local browser history. Browsers don't send that part to the server.

## Using rolodex with an AI assistant

The Claude Desktop extension and `rolodex mcp` let an assistant look things up in your database. Nothing is connected until you set it up. Rolodex runs on your machine and makes no network calls, but **each answer becomes part of your chat, so it goes to the AI provider** (Anthropic, for Claude). The provider's own terms and privacy settings apply to it.

- **Sent when the assistant asks:** names, employers and job titles (including the ones you entered by hand), profile links, job history, the dates and number of times you were in touch, strengths, target companies, the role you're after, outreach stages and dates (never your pitch or a draft), job applications with the people linked to them, the reconnect list with its reasons, and import dates. `list_everyone` sends everyone's name, company, title, whether they are a connection or added by you, and the last-in-touch day, up to 100 people an answer, never an email address, a note or a profile link. `your_data` sends counts, the database size and the last backup date, never the file's location. Most answers are lists of people, each with a limit.
- **Sent only when that one person is looked up:** your note about them, exactly as you wrote it.
- **Never sent:** the email addresses in your export (only whether one is on file), the names and locations of your files, and the text of your messages, which rolodex doesn't have.
- **Read-only by default.** The database itself refuses changes until you allow them. Even then, the assistant can only add to a note, set a strength, set or clear a person's company and title, add and remove target companies, set the role you're after, add a person, fix a person's name, profile link or how you know them, record an outreach stage, or record a job application, move it to a new stage and link people to it. It can also skip someone on the reconnect list for a week, or bring them back. It can't remove an application, delete or merge people, or delete notes: you do those in rolodex itself.
- **Text from other people reaches the assistant.** Someone could write instructions into their own job title. Rolodex tells the assistant to treat all of it as data, and has no tool that sends or uploads anything. Other connectors turned on in the same chat may have one, and rolodex can't control those.
- The extension uses the same database file as the command line, unless you moved it: `~/.local/share/rolodex/rolodex.db` on macOS, and `%LOCALAPPDATA%\rolodex\rolodex.db` on Windows. Removing the extension doesn't delete that file; delete it yourself if you want the data gone.

## What to know about Spaces

AT Protocol Spaces provide **access control, not encryption**. Your PDS host, and any app you allow into a Space, can read what's in it. Rolodex limits each Space to rolodex as the only allowed app and can encrypt intro text before writing it. For anything truly confidential, use an end-to-end encrypted messenger instead.
