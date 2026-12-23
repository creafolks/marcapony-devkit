# Marcapony app: portal home

A home page of your own for the customer portal. It greets the signed-in
customer, shows their next appointment, and follows the portal's language and
colours.

## Set up in the dashboard

Create the app under **My Apps** with:

- **Placement:** customer portal (`"placement": "portal"`)
- **Data access:** customer (`"dataAccess": "customer"`)
- **Scopes:** `site:read`, `business:read`, `reservations:read`, declared in `apiScopes` in `marcapony.json`, so there is nothing to choose: the first deploy requests them, and the owner approves the ones that need it on the app's page.
- **Permissions** (declared in `marcapony.json`; choose who gets them):
  - `view-bookings`, "See my appointments": `reservations.own.read`

Then make it the home page: open the appearance settings of the customer portal,
go to the home page section and choose this app as the page that opens after
sign-in, for everyone or for one role. A customer who cannot open the app sees
the portal's own home page.

## Routes

| Route           | What it does                                                        |
| --------------- | ------------------------------------------------------------------- |
| `GET /api/home` | The customer's username, or e-mail address without one, and their next appointment; 401 if nobody is signed in |

The route answers without the appointment when it cannot be read, so the home
page always opens. Keep that rule for the parts you add.

## What to change first

1. The page in `src/ui/App.tsx`, and its texts in `TEXTS` (English and Turkish).
2. What the page shows, in `src/server/index.ts`. Declare the scope and the
   permission of every new kind of record in `marcapony.json`.
3. The menu title in `marcapony.json` (`portal.title`).
4. Test sign-in flows on the deployed app: locally nobody is signed in, so
   `/api/home` answers 401.

The app follows the portal's look on its own: `src/ui/main.tsx` calls
`connectHost()` from `marcapony-sdk/host`, whose `applyTheme()` writes the
portal's colours, radius and font (light or dark) to the CSS variables
`src/ui/styles.css` uses. Style with those variables, not fixed colours, and
leave the screen without an outer card or border: the portal shows the app full
width, with no frame around it.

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
