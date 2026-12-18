# Deploying the website

The website at `https://rolodex.sethwatson.ai` is a Cloudflare Worker that serves static assets: the files in `site/` and nothing else from the repo. The web app's scripts are built into `site/app/` during the deploy and aren't committed. [`wrangler.jsonc`](../wrangler.jsonc) holds the configuration. Workers Builds deploys it from git: `main` goes to production, and other branches get preview URLs.

## Local preview

```sh
mise install          # Bun, plus Node for Wrangler
bun install
bun run site:dev      # http://127.0.0.1:8787, app at /app/ (rebuilds when src/ changes)
bun run site:check    # dry-run deploy (lists the files that would upload) and HTML validation
```

Wrangler runs on Node. Under Bun, `wrangler dev` answers every request with 503.

## One-time setup (Cloudflare dashboard)

1. **Create the Worker from the repo.** Go to Workers & Pages, then Create, then Import a repository. Give the Cloudflare GitHub app access to the rolodex repository; for a private repo on a personal account, grant it in GitHub's app settings. Name the Worker `rolodex`, matching `name` in `wrangler.jsonc`.
2. **Build settings.**

   | Setting | Value |
   | --- | --- |
   | Build command | (empty; `build.command` in `wrangler.jsonc` runs `bun run app:build`) |
   | Deploy command | `npx wrangler deploy` |
   | Non-production branch deploy command | `npx wrangler preview` |
   | Root directory | `/` |
   | Production branch | `main` |

   The build image installs dependencies with Bun from `bun.lock`, so `npx wrangler` uses the pinned Wrangler. If the install step rejects the lockfile, set the build variable `BUN_VERSION=1.4.5`. If a deploy can't find `bun` for the app build, set the build command above to `bun run app:build`.
3. **Custom domain.** Go to the Worker's Settings, then Domains & Routes, then Add, then Custom Domain. Enter `rolodex.sethwatson.ai`. The `sethwatson.ai` zone is in the same account, so Cloudflare creates the DNS record and certificate. Wait until the certificate is active.
4. **Verify production.**

   ```sh
   B=https://rolodex.sethwatson.ai
   curl -s -o /dev/null -w "/ %{http_code}\n" $B/                       # 200
   curl -sI $B/ | grep -iE "content-security-policy|strict-transport|x-content-type"
   curl -sI $B/app/ | grep -i content-security-policy                   # one policy, script-src 'self' 'wasm-unsafe-eval'
   for p in /app/ /app/main.js /app/worker.js /app/sqlite3.wasm; do curl -s -o /dev/null -w "$p %{http_code}\n" $B$p; done   # all 200
   curl -sI $B/ | grep -i x-robots-tag                                  # prints nothing
   curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" $B/privacy.html   # 307 to /privacy
   curl -s -o /dev/null -w "%{http_code}\n" $B/a/b/c                    # 404
   for p in /package.json /wrangler.jsonc /src/core/schema.ts; do curl -s -o /dev/null -w "$p %{http_code}\n" $B$p; done   # all 404
   ```

## Making changes

1. Work on a branch. Branch names become part of a hostname, so use lowercase letters, digits and hyphens.
2. Push it. Workers Builds publishes a preview at `https://<branch>-rolodex.<account-subdomain>.workers.dev` in about a minute. Cloudflare adds `X-Robots-Tag: noindex` to previews.
3. Merge to `main`. Production updates in about 40 seconds.

## Notes

- `workers_dev` stays `true`. Turning it off has broken branch previews on another Workers static-assets site. The canonical URL on every page points at the custom domain, so the duplicate `workers.dev` host isn't a problem.
- The `previews` block in `wrangler.jsonc` must stay, even though it's empty: `wrangler preview` fails without it.
- The `_headers` file sets the Content Security Policy. The rule for `/*` allows no scripts, forms or inline styles, so all CSS goes in `site/styles.css`. The rule for `/app/*` removes that policy (`! Content-Security-Policy`, with the space) and sets one that allows the app's own scripts, Worker and WASM. Without the removal, Cloudflare joins both and the app can't run.
- Lexicon records for F-303 (`_lexicon.rolodex.sethwatson.ai` TXT) don't conflict with the custom domain.
