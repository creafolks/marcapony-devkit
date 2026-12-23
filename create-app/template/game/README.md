# Marcapony app: game

A small game anyone can play. A visitor who signs in keeps their best score.
It shows the two ways to sign a visitor in from an app: an e-mail code on the
app's own screen, and the portal's full sign-in page.

## Set up in the dashboard

Create the app under **My Apps** with:

- **Placement:** public, with sign-in through the portal's accounts
  (`"placement": "public"`, `"accounts": "customers"`)
- **Data access:** customer (`"dataAccess": "customer"`)
- **Scopes:** none to choose. `site:read` (the site theme) is declared in `apiScopes`
  in `marcapony.json`, and the score records come with `collections`
- **Permissions** (declared in `marcapony.json`; choose who gets them):
  - `keep-score`, "Save my best score": `records.own.read`, `records.own.write`.
    Give it to every customer, or the score is not saved.

`"accounts": "customers"` on a public app is what lets a visitor open the app
without an account and sign in with the business's portal account when they
want to. The app stays on its own address and is not listed in the customer
portal. Sign-in from the app needs `"runtime": "2026-12"` or newer and the
app's own address (the one `bun run deploy` prints).

## Routes

| Route            | What it does                                                     |
| ---------------- | ---------------------------------------------------------------- |
| `GET /api/health` | Answers `{ "ok": true }`                                         |
| `GET /api/me`     | `{ "signedIn": true, "email" }` or `{ "signedIn": false }`       |
| `GET /api/score`  | The signed-in customer's best score, or `{ "best": null }`       |
| `PUT /api/score`  | Saves `{ score }` when it beats the best; 401 if nobody is signed in |

Sign-in itself has no route here. The interface calls
`marcapony-sdk/browser`, which talks to routes Marcapony serves on the app's
address under `/_marcapony/`:

| Call                                  | What it does                                           |
| ------------------------------------- | ------------------------------------------------------ |
| `auth.me()`                           | Who is signed in, and whether they may use the app     |
| `auth.options()`                      | Whether a code can be sent, what the e-mail carries, and how new accounts start |
| `auth.sendCode(email)`                | E-mails a code, a sign-in link or both, back to this page |
| `auth.waitForSignIn()`                | Waits until the visitor opens the link in this browser |
| `auth.verifyCode(email, code)`        | Signs the visitor in, or asks for the sign-up fields   |
| `signUpSheet({ fields })`             | Asks a new visitor for those fields and creates the account |
| `auth.signInUrl({ returnTo })`        | The full sign-in page: password, Google, registration  |
| `auth.signOut()`                      | Signs the visitor out of this app                      |

When the portal's sign-up asks for more than the e-mail (a username, for
example), `verifyCode` answers `needsProfile` with the fields to ask for, and
the game opens `signUpSheet()` over itself. Match it to the game's look with
the `--mp-sheet-*` CSS variables (`--mp-sheet-bg`, `--mp-sheet-fg`,
`--mp-sheet-primary`, `--mp-sheet-radius`, `--mp-sheet-font`).

The server never sees a password, a code or the session. It asks
`identityOf(...)` who the request is from, and the platform limits
`me.records` to that customer.

## Running under the site mount

The app is also served under the business's site at `/_apps/<slug>/`. There
only the hosted sign-in page exists for now: the e-mail code routes and
sign-out are not served, so the game offers the "Sign in" link, which comes
back to the page the visitor was on (the default `returnTo`), and learns who
signed in from `GET /api/me`. Signing out is not offered under the site mount;
a visitor signs out on the app's own address. A visitor the business has not
given the app to looks signed out there: the server gets no identity for them,
so each sign-in round trip ends at the same prompt.

From `marcapony-sdk` 0.28 the ready-made `auth` finds the `/_apps/<slug>/`
base by itself (this template still works it out in `src/ui/App.tsx`). Once
the platform serves the e-mail code and sign-out routes under the site mount,
the same sign-in code works there as on the app's own address.

## What to change first

1. The game in `src/ui/App.tsx`. The browser reports the score here, so a
   player can cheat; a game that matters keeps the round on the server.
2. `signInScreen` in `marcapony.json`: the title, text, logo and background of
   the sign-in page for visitors who come from this app. Put the images in
   `public/` and name them by path, such as `"/logo.svg"`.
3. Test sign-in on the deployed app: locally there are no sign-in routes and
   nobody is signed in, so the game is played without an account.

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
to Marcapony.
