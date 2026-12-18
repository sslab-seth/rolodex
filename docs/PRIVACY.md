# Privacy model

Rolodex keeps each piece of data at the most private tier that still lets it work.

| Tier (least to most private) | Where it lives | Holds | Who can read it |
| --- | --- | --- | --- |
| Public (later releases) | Your AT Protocol public repo | Profile, work history, job posts | Anyone |
| Trusted circle | A personal Space; rolodex is the only allowed app | Whether you're looking, role types, locations, target companies | Members you choose, your PDS host and rolodex. Not your employer, not the public. |
| Intro thread | One small Space per request | The intro request and the connector's response; the ask text can be encrypted by the app | The seeker and the connector, plus their PDS hosts unless the ask is encrypted |
| Private | A SQLite file on your machine (0600), or the browser's private storage for this site | Every contact, relationship strength, notes, dated job history, interaction metadata | Only you. It never leaves your machine. |

## What rolodex never does

- Store the text of your messages. Imports keep who and when, not what was said.
- Scrape LinkedIn or any other site.
- Send data anywhere unless you turn on a network feature and sign in.
- Run a server that holds your data.

## What to know about Spaces

AT Protocol Spaces provide **access control, not encryption**. Your PDS host, and any app you allow into a Space, can read what's in it. Rolodex limits each Space to rolodex as the only allowed app and can encrypt intro text before writing it. For anything truly confidential, use an end-to-end encrypted messenger instead.
