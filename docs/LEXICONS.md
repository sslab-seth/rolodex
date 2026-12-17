# Lexicons

Rolodex defines its AT Protocol record types under the `ai.sethwatson.rolodex.*` namespace, on the domain `rolodex.sethwatson.ai`. Nothing is published yet; this is the plan for v1.

| NSID | Kind | Where it lives | Purpose | Release |
| --- | --- | --- | --- | --- |
| `ai.sethwatson.rolodex.space.circle` | Space type | Seeker's PDS | Names the trusted-circle Space so consent screens say what it is | v0.3 |
| `ai.sethwatson.rolodex.circle.status` | Record (key `self`) | Trusted-circle Space | Looking or not, role types, locations, target companies, updated date | v0.3 |
| `ai.sethwatson.rolodex.authCircle` | OAuth permission set | Published lexicon | The smallest set of scopes rolodex asks for at sign-in | v0.3 |
| `ai.sethwatson.rolodex.space.intro` | Space type | Seeker's PDS | One small Space per intro thread: seeker plus connector | v0.4 |
| `ai.sethwatson.rolodex.intro.request` | Record | Intro Space | Target person, connector, the ask (optionally encrypted), expiry | v0.4 |
| `ai.sethwatson.rolodex.intro.response` | Record | Intro Space, connector's repo | Approve, decline or forward, with an optional note | v0.4 |
| `ai.sethwatson.rolodex.circle.lead` | Record | Group Space | A shared lead or referral in a referral circle | Later |

## Notes

- **Public profile records are deferred.** Rolodex will read existing professional records on the network (for example Sifa's `id.sifa.profile.position`) before defining its own.
- **Spaces is in beta.** Space-type records stay at version 0 until the spec settles.
- **Publishing** needs a DNS TXT record at `_lexicon.<group>.rolodex.sethwatson.ai` for each NSID group.
- **Changes** to these record types need an issue first. See [CONTRIBUTING.md](../CONTRIBUTING.md).
