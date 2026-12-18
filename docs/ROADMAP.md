# Roadmap

Four releases reach v1. Target months are estimates. Each release stands on its own: v0.1 and v0.2 make a complete offline product even if the Spaces beta slips.

**Now:** [rolodex.sethwatson.ai](https://rolodex.sethwatson.ai), a page explaining what LinkedIn removed from its export on December 20, 2026 (company, title and email), why an earlier export is worth keeping, and how to download what's left.

| Release | Target | Ships | Done when |
| --- | --- | --- | --- |
| v0.1 Local core | Jan 2027 | TypeScript core on Bun: LinkedIn importer, dated job history, SQLite store; network queries and the command-line tool; synthetic test fixtures | Real exports import cleanly, both full and post-2026-12-20 thin formats |
| v0.2 Web app and MCP | Feb 2027 | Web app in the browser (nothing uploaded), MCP server, target-company list, notes and relationship strength; public demo with synthetic data. **The web app, demo, target list and notes are built:** [/app/](https://rolodex.sethwatson.ai/app/). The MCP server and Claude Desktop extension are built but not yet published | Public demo is live |
| v0.3 Trusted circle | Mar 2027 | Sign in with any AT Protocol account; personal Space; circle status; lexicons published | A seeker can share status with a circle of real members |
| v0.4 Warm intros (v1) | Apr 2027 | Intro Spaces, request and response, optional encryption, invite links for connectors | Intros run end to end; docs complete |

## Later

- Referral circles for cohorts, layoff groups and alumni networks
- Public professional profile records
- US job posts with salary ranges from domain-verified employers
- An optional index server for intro paths across the network

## Not planned

- A feed, ads or engagement features
- Scraping
- Hosting user accounts or data
