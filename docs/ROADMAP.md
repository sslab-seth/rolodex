# Roadmap

Rolodex is a free, open-source (MIT) tool that turns your LinkedIn data export into a private network database on your own device, so a job seeker can find warm introductions. It answers who you know at a company, who you've lost touch with, and your best way into each company you want to work for.

On December 20, 2026, LinkedIn's export stopped including each connection's company, title and email address. Most new users will only ever have that thinner export, so the next phase of work is about rebuilding what it lost, without scraping.

## At a glance

Each phase works on its own. The first three need no account; the last two build on the AT Protocol's Spaces beta.

1. **Live now:** website and web app
2. **Next:** make a thin export useful
3. **Then:** the job-search loop
4. **Partner review**, once the loop ships
5. **Experiment:** opt-in lookups
6. **v0.3:** trusted circle
7. **v0.4 (v1):** warm intros

## Where it stands today

The website and the web app are live; notes, target companies and the Claude extension are built and in final testing.

| Part | What it does | State |
| --- | --- | --- |
| Web app at [rolodex.sethwatson.ai/app/](https://rolodex.sethwatson.ai/app/) | Import an export in the browser (nothing is uploaded), dashboard, company and contact views, search, delete all data, sample data to try | Live since December 21, 2026 |
| Website at [rolodex.sethwatson.ai](https://rolodex.sethwatson.ai) | Explains what LinkedIn removed and how to download what's left | Live |
| Command-line tool | The same import and queries, with JSON output for scripting | Built |
| Notes, strength and target companies | A note and a 1 to 5 strength per contact, a list of target companies with your best paths into each, and a backup file | Built, in final testing |
| Claude extension | Ask Claude about your network through a local server; read-only by default, with answers going to the AI provider | Built, in final testing; not yet published |
| Company and title by hand | For a thin export: enter a person's company and title, in the web app, the command line and the Claude extension; a fill-in list puts the people who matter most first, and the dashboard says what already works | Built |

## Next: make a thin export useful

A post-December 20 export has each connection's name, profile link and connection date, but no company or title, so "who do I know at Acme?" starts out empty. These come first, in this order:

1. **Built: clear next steps for a thin export.** When no export lists companies, rolodex says what already works (lost touch, the strength estimate, notes) and how to fill in the rest.
2. **Built: set company and title by hand.** A quick keyboard queue covers the 50 to 150 people who matter most, such as recent conversations, strong ties and people at target companies, not all 1,500. A later import never overwrites what you entered.
3. **Fill in a target company by paste.** Run LinkedIn's own search for your connections at a company, copy the results, and rolodex matches the names and records the company. You do the copying; nothing is automated.
4. **A "Missed the deadline?" path on the website**, for people who only have a thin export.
5. **Suggest people you probably worked with**, from your own job history, for you to confirm. This needs a privacy decision first: it means reading your own positions file from the export, which rolodex doesn't open today.

## Then: the job-search loop

Next comes one loop for the search itself: find the right person, reach out, and learn what works. Rolodex drafts messages; you send them.

1. **Who to ask, and why.** For each target company, rank who to ask by how well you know them, how recently you talked and how close their role is to the job, with the reason shown for each.
2. **Outreach with follow-ups.** Track each person from contacted to replied, meeting, referral and applied, with a reminder to follow up after 5 to 7 business days, and a short intro blurb a contact can forward.
3. **Applications linked to people.** Link each application to the person who referred you, the recruiter and your conversations, and see which channel, whether referral, warm intro or cold application, actually leads to interviews.
4. **A weekly reconnect list.** A short list of people you haven't talked to in months, each with a reason to get in touch.
5. **Match a job post to your network.** Paste a job description and see the people at that company, likely hiring managers and former employees who can tell you what it's like.
6. **Informational interviews.** A short brief before the meeting, notes afterwards, and a record of who introduced you to whom.

Rolodex goes to partners for review once this loop and the thin-export work are done.

## An experiment: opt-in lookups

After the loop, rolodex will try an optional add-on that looks up a contact's current company and title, to learn whether it is worth keeping. It is an experiment: the details get settled by building it and seeing how it works.

The add-on must:

- be separate from rolodex and off until you turn it on
- use a search service with your own account, not a rolodex one
- show you, before each lookup, exactly what leaves your device (a contact's name and profile link) and who receives it
- label every value it adds with where it came from and when, so you can check it or remove it
- never touch LinkedIn or similar sites

Rolodex itself keeps its promise to make no network calls, in the same way the Claude extension already works: what you choose to send elsewhere is disclosed plainly.

Still open: which search service, whether its terms allow keeping results, how accurate the results are, and how people feel about it.

## After that: trusted circle and warm intros

The last two releases add optional sharing on the [AT Protocol](https://atproto.com/) and its new [Spaces](https://atproto.com/blog/the-spaces-public-beta-is-now-live) feature, which is in public beta. Everything before them works with no account.

| Release | Ships | Done when |
| --- | --- | --- |
| v0.3 Trusted circle | Sign in with any AT Protocol account; a personal Space; tell a trusted circle you're looking, without your employer or the public seeing; the data formats published | A job seeker can share their status with a circle of real members |
| v0.4 Warm intros (v1) | Ask a mutual contact for an introduction they can approve, decline or forward; optional encryption; invite links for contacts who aren't on the AT Protocol yet | Introductions run end to end |

Being explored for this phase: two job seekers compare which companies they know people at, as counts only, and then ask each other for specific introductions, without either handing over a contact list.

## Ideas under consideration

These are not scheduled; reviewer feedback will decide which move up.

- **Your own contact files:** import phone contacts (vCard), Google Contacts or Outlook files, and calendar attendees, to fill in companies without sending anything anywhere.
- **Per-person privacy controls:** mark someone do-not-contact, or delete or export everything about one person.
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

Feedback is welcome; these are the questions that would help most.

1. Which parts of the job-search loop would the people you work with use first?
2. For someone with only a thin export, is entering companies for their most important contacts workable?
3. Would you trust the opt-in lookup add-on, and what would you need it to disclose?
4. Should rolodex read your own job history from the export to suggest former coworkers?
5. What is missing that would make you recommend rolodex?
