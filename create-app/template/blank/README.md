# Marcapony app: blank

A small starting point with its own backend. As an example it lists the
account's products.

## Set up in the dashboard

Create the app under **My Apps** with:

- **Placement:** public (`placement` is not set in `marcapony.json`)
- **Data access:** visitor
- **Scopes:** `products:read`, `site:read`, declared in `apiScopes` in `marcapony.json`, so there is nothing to choose: the first deploy requests them, and the owner approves the ones that need it on the app's page
- **Permissions:** none

## Routes

| Route                 | What it does                                   |
| --------------------- | ---------------------------------------------- |
| `GET /api/health`     | Answers `{ "ok": true }`                       |
| `GET /api/site-theme` | The website's theme, or null without `site:read` |
| `GET /api/products`   | Up to 12 published products of the account     |

On the site, the app takes the website's colours, radius and font:
`src/ui/site-theme.ts` reads `/api/site-theme` and writes them onto the CSS
variables `src/ui/styles.css` uses. Inside the customer portal the portal's
own theme applies instead: `src/ui/main.tsx` calls `connectHost()` from
`marcapony-sdk/host`, whose `applyTheme()` writes the portal's colours, radius
and font, and whose `trackLocation()` keeps the portal's address on the app's
current page.

The interface calls its own routes with relative paths (`api/products`, not
`/api/products`), and `vite.config.ts` sets `base: './'`. The app is served on
its own host and under the site's `/_apps/<slug>/` address, and only relative
URLs work in both. Keep new calls and asset references relative. That holds for
pages at the app root: an app that adds a client router should use hash routing
or keep flat paths, because a nested path breaks `./assets/...` under the mount.

## What to change first

1. Replace the products example in `src/server/index.ts` and `src/ui/App.tsx`
   with what the app is for.
2. Add the scopes the new calls need to `apiScopes` in `marcapony.json` and
   deploy. The owner approves the ones that need it on the app's page; then
   run `bun run link` again so `AGENTS.md` lists them.
3. Set the page title in `index.html`.

## Develop and publish

Requires [Bun](https://bun.sh).

```sh
bun install
bun run link     # paste the connection code from the app's page; writes .env.local and AGENTS.md
bun run dev      # interface and /api routes on your machine
bun run deploy   # build and publish; prints the address
```

`.env.local` holds the app key. Never commit it, and never send it to the
browser: the interface calls this app's own `/api` routes, and only those talk
to Marcapony. `MARCAPONY_APP_ID` is set by Marcapony when the app is deployed;
locally there is none, so nobody is signed in during `bun run dev`.

New apps start in test mode: writes are simulated until you switch test mode off
on the app's page. Pass an `idempotencyKey` to every create call so a retry
cannot create the same thing twice.
