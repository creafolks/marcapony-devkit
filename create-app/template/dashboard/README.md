# Marcapony app: dashboard

An app your team uses inside the Marcapony dashboard. As an example it shows
the day's reservations and a page for one reservation. It has no public
address: team members open it from the dashboard's menu, under the name the
owner gives it.

## Set up in the dashboard

Create the app under **My Apps** with:

- **Placement:** dashboard (`"placement": "dashboard"`)
- **Data access:** team (`"dataAccess": "team"`)
- **Scopes:** `reservations:read`, declared in `apiScopes` in `marcapony.json`, so there is nothing to choose: the first deploy requests them, and the owner approves the ones that need it on the app's page
- **Plugin:** the account needs reservations enabled
- **Permissions** (declared in `marcapony.json`; choose which members get them):
  - `view`, "See reservations": `reservations.read`

A member's own role still applies: someone who may not see reservations in the
dashboard cannot see them through this app either.

## Routes

| Route                          | What it does                                                          |
| ------------------------------ | --------------------------------------------------------------------- |
| `GET /api/me`                  | The signed-in member; 401 if nobody, 403 for anyone but a team member |
| `GET /api/reservations?date=YYYY-MM-DD` | Reservations on that day, earliest first                     |
| `GET /api/reservations/:id`    | One reservation                                                       |

## How it fits the dashboard

- `src/ui/main.tsx` calls `connectHost().applyTheme()` from
  `marcapony-sdk/host`, so the app follows the dashboard's light or dark mode.
  Outside the dashboard the host calls do nothing.
- `src/ui/App.tsx` tells the dashboard its title (`host.setTitle`) and every
  change of path (`host.navigate`), so reload, back and shared links open the
  same screen. The app has real paths (`/reservations/123`), so `vite.config.ts`
  uses `base: '/'` and the interface calls `/api/...` with a leading slash.
- Styles come from `marcapony-sdk/ui.css` (`mp-page`, `mp-title`, `mp-list`,
  `mp-notice`, `mp-empty` and the rest) and from theme variables in
  `src/ui/styles.css`. `src/ui/portal-theme.ts` and `src/ui/site-theme.ts` come
  from the shared base and are not used here: delete them if you like.
- When the dashboard asks for a confirmation, a toast, a record page or a
  message for Marco, use `host.confirm`, `host.toast`, `host.open` and
  `host.askMarco`.

## Style rules

The platform checks an app's styles when it is deployed and refuses the deploy
on fixed colours, gradients, glass and blur, side stripes, uppercase micro-labels,
icon tiles and external fonts. Follow the dashboard's own look:

- Use only theme tokens (`rgb(var(--primary))`), never fixed colours. Light and
  dark come from the host.
- A page is a heading and its content, left-aligned, at most `max-w-4xl`, with
  no card around the whole screen. A section is a plain medium-weight heading.
- Controls are `h-9 rounded-md`. One solid primary pill action per area; the
  rest are outline or ghost.
- Icons only where the text cannot say it, lucide only. No icon tiles, tinted
  medallions or coloured side stripes.
- A selected item is `text-primary font-semibold`. A status is a dot and text.
- An empty state is one dashed area, with no illustration.
- Copy is short and concrete.

## What to change first

1. Which data the list shows: the reservations in `src/server/index.ts` and the
   rows in `src/ui/App.tsx`.
2. The permissions in `marcapony.json`, and the scopes the app's key needs
   (`apiScopes`).
3. Test it on the deployed app, from the dashboard: locally nobody is signed
   in, so `/api/me` answers 401.

## Develop and publish

Requires [Bun](https://bun.sh).

```sh
bun install
bun run link     # paste the connection code from the app's page; writes .env.local and AGENTS.md
bun run dev      # interface and /api routes on your machine
bun run deploy   # build and publish
```

`.env.local` holds the app key. Never commit it, and never send it to the
browser: the interface calls this app's own `/api` routes, and only those talk
to Marcapony. `MARCAPONY_APP_ID` is set by Marcapony when the app is deployed;
locally there is no identity, so `/api/me` answers 401.
