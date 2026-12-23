# Deploying the website

The website at `https://rolodex.sethwatson.ai` is a Cloudflare Worker that serves static assets: the files in `site/` and nothing else from the repo. The web app's scripts (`site/app/`) and the Claude extension download (`site/download/`, with its checksum) are built during the deploy by `bun run site:build` and aren't committed. [`wrangler.jsonc`](../wrangler.jsonc) holds the configuration. Workers Builds deploys it from git: `main` goes to production, and other branches get preview URLs.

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
   | Build command | (empty; `build.command` in `wrangler.jsonc` runs `bun run site:build`) |
   | Deploy command | `npx wrangler deploy` |
   | Non-production branch deploy command | `npx wrangler preview` |
   | Root directory | `/` |
   | Production branch | `main` |

   The build image installs dependencies with Bun from `bun.lock`, so `npx wrangler` uses the pinned Wrangler. Set the build variable `BUN_VERSION=1.4.5`: it keeps the install step from rejecting the lockfile, and it fixes the extension download's bytes. The packed extension depends only on its contents, but a different Bun minifies the server differently, so a Bun upgrade on Workers Builds changes the download's checksum. If a deploy can't find `bun` for the site build, set the build command above to `bun run site:build`.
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
   curl -sI $B/download/rolodex.mcpb | grep -iE "content-type|content-disposition"   # application/octet-stream, attachment
   V=$(bun -p "require('./package.json').version")
   curl -s $B/download/rolodex-$V.mcpb.sha256 | sed "s/rolodex-$V.mcpb/-/" > /tmp/sum
   curl -s $B/download/rolodex.mcpb | sha256sum -c /tmp/sum                # -: OK
   for p in /package.json /wrangler.jsonc /src/core/schema.ts; do curl -s -o /dev/null -w "$p %{http_code}\n" $B$p; done   # all 404
   ```

## Making changes

1. Work on a branch. Branch names become part of a hostname, so use lowercase letters, digits and hyphens.
2. Push it. Workers Builds publishes a preview at `https://<branch>-rolodex.<account-subdomain>.workers.dev` in about a minute. Cloudflare adds `X-Robots-Tag: noindex` to previews.
3. Merge to `main`. Production updates in about 40 seconds.

## Releasing the Claude extension

The site always serves the extension built from `package.json`'s version: `/download/rolodex.mcpb`, `/download/rolodex-<version>.mcpb` and its `.sha256`. `bun run site:build` refuses a version that isn't plain `MAJOR.MINOR.PATCH` (no `-dev`), so a prerelease can't be deployed. The checksum is made in the same build as the file, because the bundle isn't byte-reproducible.

On release day (1.0.0, December 31, 2026): set `"version": "1.0.0"` in `package.json`, push a branch, check that the preview's `/download/rolodex-1.0.0.mcpb.sha256` matches its `/download/rolodex.mcpb` and that the home page says Version 1.0.0, then merge.

## Notes

- `/download/*` is served as `application/octet-stream` with `Content-Disposition: attachment`, never a zip type: Safari unpacks zips it downloads, which would turn the `.mcpb` into a folder.
- `workers_dev` stays `true`. Turning it off has broken branch previews on another Workers static-assets site. The canonical URL on every page points at the custom domain, so the duplicate `workers.dev` host isn't a problem.
- The `previews` block in `wrangler.jsonc` must stay, even though it's empty: `wrangler preview` fails without it.
- The `_headers` file sets the Content Security Policy. The rule for `/*` allows no scripts, forms or inline styles, so all CSS goes in `site/styles.css`. The rule for `/app/*` removes that policy (`! Content-Security-Policy`, with the space) and sets one that allows the app's own scripts, Worker and WASM. Without the removal, Cloudflare joins both and the app can't run.
- Lexicon records for F-303 (`_lexicon.rolodex.sethwatson.ai` TXT) don't conflict with the custom domain.
