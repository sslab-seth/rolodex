# Roadmap

Rolodex is a free tool for owning your professional network off the platform. It takes the contacts a platform lets you download (LinkedIn's data export first) into a private database on your own device, lets you add the people no export lists, and lets you take it all with you again. It answers who you know at a company, where your connections work and who you've lost touch with.

Job seekers are the first use, and the first audience rolodex is built for: the command line and the Claude extension add your best way into each company you want to work for, and keep track of each ask. Making the source public at 1.0 is how we hope to hear from them.

On December 20, 2026, LinkedIn's export stopped including each connection's company, title and email address. Most new users will only ever have that thinner export, so the work toward 1.0 starts with rebuilding what it lost, without scraping.

## At a glance

Version 1.0 is the complete local tool: everything works on your own device, with no account. The source code opens at 1.0. Sharing on the AT Protocol comes in 2.0.

1. **Live now:** website and web app
2. **Toward 1.0:** make a thin export useful
3. **Toward 1.0:** add and manage people, and see where your data lives
4. **Toward 1.0:** the job-search loop, for job seekers
5. **Released December 31, 2026: 1.0**, with the source code open and the Claude extension published
6. **After 1.0:** partner review, the rest of the loop, and an opt-in lookups experiment
7. **2.0:** trusted circle and warm intros

## Where it stands today

Rolodex 1.0 was released on December 31, 2026, with the Claude extension published as 1.0.0 and the source open.

| Part | What it does | State |
| --- | --- | --- |
| Web app at [rolodex.sethwatson.ai/app/](https://rolodex.sethwatson.ai/app/) | Import an export in the browser (nothing is uploaded); people, their companies and roles, notes, strength and how long since you were in touch; add, merge and delete people; download your notes or everyone as a spreadsheet; sample data to try | Live since December 21, 2026 |
| Website at [rolodex.sethwatson.ai](https://rolodex.sethwatson.ai) | Explains what LinkedIn removed and how to download what's left | Live |
| Command-line tool | Everything in the web app, plus the job search: target companies, who to ask, outreach, applications and a weekly reconnect list, with JSON output for scripting | Built |
| Notes, strength and target companies | A note and a 1 to 5 strength per contact, a list of target companies with your best paths into each, and a backup file | Built |
| Claude extension | Ask Claude about your network through a local server; read-only by default, with answers going to the AI provider. macOS and Windows | Published (1.0.0), unsigned, with a SHA-256 checksum |
| Company and title by hand | For a thin export: enter a person's company and title, in the web app, the command line and the Claude extension; a fill-in list puts the people who matter most first, and the dashboard says what already works | Built |

## Toward 1.0: make a thin export useful

A post-December 20 export has each connection's name, profile link and connection date, but no company or title, so "who do I know at Acme?" starts out empty. These come first, in this order:

1. **Built: clear next steps for a thin export.** When no export lists companies, rolodex says what already works (lost touch, the strength estimate, notes) and how to fill in the rest.
2. **Built: set company and title by hand.** A quick keyboard queue covers the 50 to 150 people who matter most, such as recent conversations, strong ties and people at target companies, not all 1,500. A later import never overwrites what you entered.
3. **Built: fill in a target company by paste.** Run LinkedIn's own search for your connections at a company, copy the results, and rolodex matches the names and records the company. You do the copying; nothing is automated.
4. **Built: a "Missed the deadline?" path on the website**, for people who only have a thin export. The site now leads with contacts you own, not with LinkedIn's export.

## Toward 1.0: add and manage people, and see where your data lives

Today everyone in rolodex comes from a LinkedIn export. A job search also involves people who aren't LinkedIn connections, such as recruiters, people you meet at events and the people you're introduced to.

1. **Built: add a person yourself**, with a name and, if you like, a company, title, LinkedIn profile link and how you know them. This works in the web app, the command line and the Claude extension.
2. **Built: edit, merge and delete people.** Fix a name, or delete one person. If someone you added later appears in an export with the same profile link, rolodex combines the two and keeps everything you entered.
3. **Built: everything about one person:** export or delete everything rolodex holds about a single contact.
4. **Built: see where your data lives.** The web app gets a "Your data" page that says what is stored, where, how to back it up and how to delete it. The command line prints the database file's location and can open its folder, and the Claude extension can answer "where is my data?"

## Toward 1.0: the job-search loop

Next comes one loop for job seekers, the first use: find the right person, reach out, and learn what works. It lives in the command line and the Claude extension; the web app keeps to your network. Rolodex drafts messages; you send them.

1. **Built: who to ask, and why.** For each target company, rank who to ask by how well you know them, how recently you talked and how close their role is to the job, with the reason shown for each.
2. **Built: outreach with follow-ups.** Track each person from contacted to replied, meeting, referral and applied, with a reminder to follow up after 5 to 7 business days, and a short intro blurb a contact can forward.
3. **Built: applications linked to people.** Link each application to the person who referred you, the recruiter and your conversations, and see which channel, whether referral, warm intro or cold application, actually leads to interviews.
4. **Built: a weekly reconnect list.** A short list of people you haven't talked to in 90 days or more, each with a reason to get in touch now: they work at a target company or used to, changed jobs, your connection anniversary is this week, or you used to talk often. Skip someone for a week, or start outreach from the list.

## 1.0: release

Released on December 31, 2026. 1.0 was done when:

- everything above works in the command line and the Claude extension, and your network (people, companies, notes, strength, your data) in the web app too
- the Claude extension is published, with its supported systems stated plainly
- a real job search is running through rolodex
- a newcomer, with the sample data, finds who they know at a company, sees who they've lost touch with, and knows how to take their data with them, in five minutes
- the source code is public under the MIT license

**Open core.** The rolodex app, meaning the web app, the command line, the Claude extension and the core they share, is open source under MIT from 1.0, and it always works on its own. Optional add-ons and services, such as the lookups experiment below, are separate, are off unless you turn them on, and may not be open source.

## After 1.0

**Partner review.** Once 1.0 is out for anyone to use, partners review it, and their feedback decides what comes next.

**The rest of the loop:**

1. **Match a job post to your network.** Paste a job description and see the people at that company, likely hiring managers and former employees who can tell you what it's like.
2. **Informational interviews.** A short brief before the meeting, notes afterwards, and a record of who introduced you to whom.
3. **Suggest people you probably worked with**, from your own job history, for you to confirm. This needs a privacy decision first: it means reading your own positions file from the export, which rolodex doesn't open today.

### An experiment: opt-in lookups

Rolodex will try an optional add-on that looks up a contact's current company and title, to learn whether it is worth keeping. It is an experiment: the details get settled by building it and seeing how it works.

The add-on must:

- be separate from rolodex and off until you turn it on
- use a search service with your own account, not a rolodex one
- show you, before each lookup, exactly what leaves your device (a contact's name and profile link) and who receives it
- label every value it adds with where it came from and when, so you can check it or remove it
- never touch LinkedIn or similar sites

Rolodex itself keeps its promise to make no network calls, in the same way the Claude extension already works: what you choose to send elsewhere is disclosed plainly.

Still open: which search service, whether its terms allow keeping results, how accurate the results are, and how people feel about it.

## 2.0: trusted circle and warm intros

Version 2 adds optional sharing on the [AT Protocol](https://atproto.com/) and its new [Spaces](https://atproto.com/blog/the-spaces-public-beta-is-now-live) feature, which is in public beta. Everything in 1.0 keeps working with no account.

| Release | Ships | Done when |
| --- | --- | --- |
| 2.0 Trusted circle | Sign in with any AT Protocol account; a personal Space; tell a trusted circle you're looking, without your employer or the public seeing; the data formats published | A job seeker can share their status with a circle of real members |
| 2.1 Warm intros | Ask a mutual contact for an introduction they can approve, decline or forward; optional encryption; invite links for contacts who aren't on the AT Protocol yet | Introductions run end to end |

Being explored for this phase: two job seekers compare which companies they know people at, as counts only, and then ask each other for specific introductions, without either handing over a contact list.

## Ideas under consideration

These are not scheduled; feedback after 1.0 will decide which move up.

- **Your own contact files:** import phone contacts (vCard), Google Contacts or Outlook files, and calendar attendees, to fill in companies without sending anything anywhere.
- **Do not contact:** mark someone so rolodex never suggests them.
- **Job-change radar:** notice who changed jobs, from your entries and from comparing exports over time.
- **Keeping relationships healthy:** a record of help given and received, a references manager, thank-you notes to everyone who helped once you land a job, and support for contacts at a company with layoffs.
- **Recruiter ledger:** which recruiter covers which companies, and who submitted you where, to avoid duplicate submissions.
- **Network habits:** how much of your network you've been in touch with lately, and a weekly conversations goal.
- **Events and travel:** see who in your network is near an event or a city you're visiting.
- **Wider networks:** referral circles for cohorts, layoff groups and alumni networks, public professional profiles, job posts with salary ranges from verified employers, and an optional index of introduction paths across the network.

## Not planned

- A feed, ads or engagement features
- Scraping LinkedIn or similar sites, by automation or by a browser extension: it risks your account in the middle of a search and goes against LinkedIn's terms
- Sending messages on your behalf
- Hosting user accounts or data

## Questions for reviewers

After 1.0, feedback is welcome; these are the questions that would help most.

1. Which parts of the job-search loop do the people you work with use, and which do they skip?
2. For someone with only a thin export, is entering companies for their most important contacts workable?
3. Would you trust the opt-in lookup add-on, and what would you need it to disclose?
4. Should rolodex read your own job history from the export to suggest former coworkers?
5. What is missing that would make you recommend rolodex?
