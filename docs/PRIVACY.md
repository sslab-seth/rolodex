# Privacy model

Rolodex keeps each piece of data at the most private tier that still lets it work.

| Tier (least to most private) | Where it lives | Holds | Who can read it |
| --- | --- | --- | --- |
| Public (later releases) | Your AT Protocol public repo | Profile, work history, job posts | Anyone |
| Trusted circle | A personal Space; rolodex is the only allowed app | Whether you're looking, role types, locations, target companies | Members you choose, your PDS host and rolodex. Not your employer, not the public. |
| Intro thread | One small Space per request | The intro request and the connector's response; the ask text can be encrypted by the app | The seeker and the connector, plus their PDS hosts unless the ask is encrypted |
| Private | A SQLite file on your machine (0600), or the browser's private storage for this site | Every contact, relationship strength, notes, target companies, dated job history, interaction metadata | Only you. It never leaves your machine. |

## What rolodex never does

- Store the text of your messages. Imports keep who and when, not what was said.
- Scrape LinkedIn or any other site.
- Send data anywhere unless you turn on a network feature and sign in.
- Run a server that holds your data.

## The web app

- The export is opened and read in your browser. Only the five files rolodex needs are read, and none of it is uploaded.
- Your network is stored in the browser's private storage for this site. It isn't encrypted, so anyone who can use your browser profile can open it.
- **Delete my data** in the app removes it. So does clearing the site's data in the browser.
- Browsers can clear a site's storage on their own; Safari may after a week of use without a visit. Keep the export file: importing it again is safe. It doesn't bring back your notes, strengths or target companies, so download those too.

## Your notes

- Notes and strengths are about other people. They stay on your device, in the same unencrypted database as the rest.
- A notes file (**Download my notes**, or `rolodex backup`) holds your notes, strengths and target companies. It identifies people by LinkedIn profile address, or by a hash when they have none; it adds no names or email addresses beyond what you typed. It isn't encrypted, so anyone who has it can read it. The command line creates it with mode 0600.
- Deleting your data deletes your notes for good, unless you kept a notes file.
- Restoring treats the file as untrusted: its size and every field are checked, and a damaged file changes nothing.
- Company names and searches are part of the page address after the `#`, so they appear in your local browser history. Browsers don't send that part to the server.

## What to know about Spaces

AT Protocol Spaces provide **access control, not encryption**. Your PDS host, and any app you allow into a Space, can read what's in it. Rolodex limits each Space to rolodex as the only allowed app and can encrypt intro text before writing it. For anything truly confidential, use an end-to-end encrypted messenger instead.
