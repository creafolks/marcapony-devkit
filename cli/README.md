# marcapony

The Marcapony CLI. Connects a project to your Marcapony app and publishes it.
Marcapony does the hosting; there is nothing for you to set up.

```bash
npx marcapony app link
npx marcapony app deploy
```

## `marcapony login`

Log in once from your machine instead of keeping a deploy key in every project:

```bash
npx marcapony login            # shows a code; approve it in the dashboard and pick the business
npx marcapony app link         # no pairing code: pick the app and environment
npx marcapony app deploy       # uses your login
```

- The login is kept in the system keychain (macOS Keychain, Windows Credential
  Manager, or the Secret Service on Linux), never in a project. It works in the
  business you picked when you approved it; log in again with
  `--account <slug>` for another one. Unused for 90 days, it expires.
- A project linked this way gets `.marcapony/project.json` (the app and
  environment, no secret; commit it) and a key in `.env.local` that your app
  uses in local development. That key can read and write the environment's
  data but cannot deploy or read the source.
- `marcapony app link --refresh` moves a project linked with a pairing code to
  your login and revokes its old deploy key.
- `marcapony login status` lists your logins and says what the current folder
  deploys with. `marcapony logout` revokes a login; so does "İptal et" under
  Settings > Security in the dashboard.
- No keychain (a server or container): use `MARCAPONY_API_KEY` from
  `marcapony app link --ci`, or `marcapony login --insecure-file` to keep the
  login in a file only you can read.

Which credential a command uses: `MARCAPONY_API_KEY` from the environment
first, then your login for a project linked with it, then the deploy key in
`.env.local`.

### For agencies: `marcapony agency`

```bash
npx marcapony agency login                                      # approve in the dashboard and pick the agency
npx marcapony agency clients                                    # the client accounts you reach
npx marcapony agency clients create --file list.csv --dry-run   # check the list, open nothing
npx marcapony agency clients create --file list.csv
npx marcapony agency logout
```

```csv
domain,name,package,period,locales
example.com,Example Bakery,Premium,yearly,tr|en
```

- The agency login is separate from `marcapony login`, lasts 30 days and
  reaches only the client accounts you reach in the dashboard. Members who
  manage the agency's keys can revoke it there.
- `domain`, `name` and `locales` (the default language first) are required.
  `domain` identifies the row when a list is run again. It is not connected to
  the client; do that in the dashboard.
- Save the list as UTF-8.
  `package` and `period` (`monthly` or `yearly`) work when Marcapony enabled
  opening clients on a package for your agency.
- The whole list is checked before the first account opens. A run that stopped
  is started again with the same command: a domain is never opened twice.

### Releases from the terminal

```bash
npx marcapony app release              # test's live version to production
npx marcapony app release list
npx marcapony app rollback 3
npx marcapony app release retry 4
```

`release` shows the changes and anything that blocks the release, asks you to
confirm (`--yes` skips the prompt; a version with warnings also needs
`--acknowledge-warnings`), and waits until the release is live. These
commands need your login: an app key, even one for production, cannot take a
version live.

## `marcapony app link`

Run once per project. Generate a one-time pairing code on the app's page in your
Marcapony dashboard, then:

```bash
npx marcapony app link --code mpl_…
```

The code is exchanged for a freshly minted key for the app's **test**
environment. The CLI writes it directly into `.dev.vars`:

```
MARCAPONY_API_KEY=mpk_…
MARCAPONY_API_URL=https://api.marcapony.com/ext/v1
```

Raw keys never travel through a clipboard and are never printed. Existing
`.dev.vars` lines and comments are preserved. `.dev.vars` is added to `.gitignore`
when it is not ignored yet; never commit it.

It also creates `marcapony.json`:

```jsonc
{
  "app": "my-app",
  "build": "bun run build",
  "worker": "dist/worker/index.js",
  "assets": "dist/client",
}
```

An existing `marcapony.json` is never overwritten — only missing fields are
filled in.

`link` prints the platform the folder is linked to (`Platform  production
(https://api.marcapony.com)`). A pairing code names the platform that issued it
in its prefix (`mpl_prd_…`, `mpl_stg_…`). When that is not the platform the CLI
talks to, `link` stops before sending the code anywhere and prints the
`--cli-env` to run it with; it never tries the code on another platform.

### Keys and renewal

A key lasts 90 days. Linking again with a new pairing code renews it: the new
key is written first, then your earlier key for the same environment is
revoked, so a project never holds more than one live key of yours. Keys made by
teammates and keys made with `--ci` are not touched. Keys made before 0.7.0
carry no label and are not revoked by a re-link either; revoke them from the
app's page in the dashboard. From 14 days before the expiry, every deploy
prints a warning with the command to run.

For a CI pipeline, link with `--ci`:

```bash
npx marcapony app link --code mpl_… --ci
```

The key is labelled "CI" in the dashboard and linking it revokes nothing, so
several pipelines can each have one. Store it in the pipeline's secret store as
`MARCAPONY_API_KEY` and remove it from your machine. The app's page in the
dashboard lists every CLI key of the environment, who made it, when it was last
used and when it expires, and revokes any of them.

## `marcapony app deploy`

```bash
npx marcapony app deploy
```

1. Checks `marcapony.json` with Marcapony, so a deploy it would refuse stops
   before anything is built.
2. Checks that nobody deployed to this environment since this project last
   synced with it (see [Working as a team](#working-as-a-team)).
3. Runs the `build` command from `marcapony.json`.
4. Saves the source and uploads the built backend and, if configured, the
   `assets` directory. Marcapony publishes it and supplies
   `MARCAPONY_API_KEY` / `MARCAPONY_API_URL` at runtime.
5. Waits until it is live, prints the address (`Live: <address>`) and records
   the new version in `marcapony.lock`. The address is the one the platform
   reports for the app; once the app's address was changed on the platform, the
   deploy also rewrites `app` in `marcapony.json` to the current name and says
   so.

When the platform reports the deploy as failed, the CLI prints `Deploy failed:`
with the reason and exits with a non-zero code; the version that was live keeps
serving. A deploy still running after
the wait prints its deployment id so you can check it later.

There is no `--env` flag: the target environment is derived from the key, so
deploying with the test key targets the test environment.

### API scopes and the owner's approval

Declare the API scopes the app's server calls need in `apiScopes`:

```jsonc
{
  "apiScopes": [
    "products:read",
    { "scope": "customers:read", "reason": "Shows a customer's past bookings" }
  ]
}
```

Declared means requested. Each deploy grants at once the scopes that only read
published storefront data (and, in the portal, the ones that reach only the
signed-in person's own data). Every other scope, and a wider `placement` or
`dataAccess` than the app has, becomes a request the business owner approves on
the app's page in the dashboard. The deploy never waits for that: the app runs
with what it holds, and a call that needs a waiting scope answers 403
`insufficient_scope` (`ScopePendingError` in `marcapony-sdk`) until the owner
approves it, after which it works without a new deploy. Only a person approves
a request, in the dashboard; the CLI, the API and AI assistants cannot.

A scope an earlier deploy declared and this one does not is removed from the
app's keys; scopes the owner added in the dashboard stay. Leaving `apiScopes`
out keeps the app's scopes as they are. The platform checks the scope names, so
an unknown one stops the deploy before the build.

The deploy prints what it did:

```
Permissions:
  Granted: products:read
  Waiting for the owner's approval:
    - scope customers:read ("Shows a customer's past bookings")
  The business owner approves them on the app page in the dashboard: https://…
```

An app an AI assistant created answers only on its preview address until a
person presses "Yayına al" on its app page. Its deploys print
`Preview: <address>` instead of `Live: <address>`, with a line that says so.

### Saving the source

Each deploy also saves the project source to Marcapony, so every version keeps
the code it was built from. The CLI prints one line about it:

```
Source saved: commit 1a2b3c4 (12 file(s))
```

or `Source not saved:` with the reason. Saving the source never stops a deploy:
if it fails, the deploy still goes live.

The commit carries a `Bundle-Hash` trailer, the sha256 of the bundle the deploy
uploads, so the platform can check that a version's code and bundle belong
together before it releases that version to production.

- Files ignored by `.gitignore` or `ignore` in `marcapony.json`, `node_modules`,
  the build output and credential files (`.env.local`, `.dev.vars`, keys) are
  never sent.
- Before saving, the files are scanned for secrets: API keys of common
  providers (payment, cloud, AI, source hosting), private keys, tokens with a
  private role, and quoted high-entropy values assigned to names such as
  `secret`, `token` or `password`. On a finding the source is not saved and the
  CLI prints `path:line`, the rule and the first four characters of the value.
  The deploy itself goes on.
- A test value can be allowed with a `marcapony-scan: allow` comment on its
  line or the line above. Allowed matches are still listed. Files named
  `*.test.*` or under `__fixtures__/` are exempt from the high-entropy rule, never
  from the provider patterns. Marcapony scans the saved source again on its
  side, where the comment only exempts the high-entropy rule.
- `npx marcapony scan` runs the same scan alone over the same files, for a
  pre-commit hook or a CI step.
- `--message <text>` stores a version message with the saved source.
- `--no-source` skips saving for one deploy. Set `MARCAPONY_SOURCE_PUSH=0` to
  skip it every time.

#### The size limit

Each app's saved source may use up to 50 MB: the files of every environment's
latest version, each counted once. After a push the CLI prints the usage as last
measured:

```
Source repo: 12.4 / 50 MB (37.6 MB left)
```

At or over the limit, a deploy that saves source is refused with exit code 4
and both numbers; push a version without the large files (the push itself is
always accepted), or deploy with `--no-source`. Right after such a push the
platform measures the repo again, and the CLI waits for it. Directories such as
`node_modules`, `.git` and `.wrangler`, and credential files, are never saved:
the platform blocks a version that contains them, however it was pushed.

## Working as a team

Several people, CI and coding agents can deploy the same app. Nothing replaces
a change its author has not seen:

- `marcapony.lock` records, per environment, the version this project last
  synced with. It holds no secret. **Commit it** with the rest of your project,
  so a fresh checkout, CI and every agent share it.
- If someone deployed after your last sync, `marcapony app deploy` stops before
  the build and tells you who, with exit code 2. Run `marcapony app pull`, or
  `marcapony app deploy --force` to replace their changes (the dashboard shows
  that you did).
- When the app's production goes live through releases (a version tested in
  the test environment is promoted with **Canlıya al** in the dashboard), a
  deploy with the production key is refused with exit code 4. For a hotfix,
  the owner allows one direct deploy on the app page; it is valid for 30
  minutes, and `marcapony app deploy --direct` uses it.
- `marcapony app pull` merges the newer version into your files. Files you did
  not touch are updated; files both sides changed are merged, and overlapping
  changes get git's conflict markers (`<<<<<<<`, `|||||||`, `=======`,
  `>>>>>>>`) with exit code 3. A deploy refuses files that still contain
  markers. `--patch` prints the changes instead of applying them, `--check`
  runs your build afterwards, and `--yes` merges into files with uncommitted
  changes without asking.
- `marcapony app status` shows the latest saved version, your base and the
  next command to run.

### Starting from the saved source

`marcapony app clone <dir> --code <code>` clones an environment's saved source
into a new or empty directory and links it, with a pairing code from the app
page. The clone is ready to edit and deploy, and its commit is the base in
`marcapony.lock`. The read token is handed to git only; it is never printed or
written to a file. A version the platform's scan blocked is not cloned. A
project that is already a git clone of the environment's branch takes its
checked-out commit as the base after `marcapony app link`.

### Changes handed over from the dashboard

An app's owner can set its changes from the dashboard (for example ones the
AI assistant proposed) to be handed over to the developers instead of being
saved on the environment. An approved change then waits for you:

```bash
marcapony app proposals list
marcapony app proposals pull <id>
```

`proposals pull` merges the change into your files the same way as
`marcapony app pull`, with the same conflict markers, exit code 3 and `--yes`,
but it does not move the base in `marcapony.lock`. Check that it builds, commit
it to your own git and deploy: the deploy that contains the change closes it in
the dashboard.

If your team keeps its code in its own git repository, that stays the source of
truth: when your files already contain a teammate's change, `pull` only moves
the base. Giving each developer or agent an environment of its own (for
example `test-ayse`) and meeting on `test` through pulls also works well.

### Plain git: `git push` and `git fetch`

The platform is also a git remote. In a linked project that is a git
repository:

```bash
marcapony app remote add --env test
git push marcapony
```

`remote add` adds a remote named `marcapony` (`--name` picks another) whose
push goes to the branch of `--env`, or of the linked environment when it is
left out, and sets this CLI as git's credential helper for that host. Both are
written to the repository's own git config, never your global one; `marcapony
app remote remove` takes them out again.

Each time git talks to the remote, the helper hands it a password valid for
15 minutes. It is made from your `marcapony login` in a folder linked with the
login, and from the folder's deploy key in a folder linked with a pairing code
(your login is tried only when the key cannot reach the app).
`MARCAPONY_API_KEY` from the environment comes first, for CI and agents. A deploy key pushes only to its own environment; with a
login you can push to every environment of the app. Nothing else is stored.

What a push does:

- It lands only on the branch of an existing environment; an unknown branch,
  a delete, a tag or several branches at once are refused.
- A push that is not a fast-forward is refused (`git pull --rebase`, or
  `marcapony app pull`, then push again). An environment where the owner
  turned on "Zorla push'a izin ver" in the dashboard takes a forced push, and
  the dashboard records it. Production and protected environments never do.
- Production takes pushes only while the app does not go live through
  releases; otherwise use `marcapony app release`.
- The platform scans every push. Where the environment builds on push, a
  clean push is built and deployed, and `git push` prints where to follow
  the build. Each business has a daily build allowance; a push past it still
  lands, without a build, and says so.

`git fetch marcapony` shows each environment's branch once its latest commit
has passed the scan.

## Settings and secrets

An app often needs values of its own, such as a payment provider's key or a
webhook address. Set them per environment, in the dashboard or from the CLI;
the app reads them from `env`, like `MARCAPONY_API_KEY`.

```bash
marcapony app env set IYZICO_API_KEY --secret   # asks for the value, hidden
echo "https://example.com/hook" | marcapony app env set BOOKING_WEBHOOK_URL
marcapony app env list [--show]
marcapony app env delete BOOKING_WEBHOOK_URL
```

- A value is never taken from the command line, so it stays out of your shell
  history: type it at the hidden prompt or pipe it in.
- A secret is never shown again; `list --show` prints settings only.
- A change reaches the running app at once, without a deploy.
- Names use capital letters, digits and underscores; `MARCAPONY_` is reserved.
  An environment holds up to 50 values of up to 5 KiB each.
- For local development, keep your own values in your local env file. Nothing
  downloads secrets.

### Settings for installed apps

An app that other accounts install from the Hub can't be configured from their
terminal. Declare what the installing account fills in under `settings` in
`marcapony.json`. The dashboard turns the list into a form on install, and each
answer becomes a value of the installed app's environment, read as `env.NAME`.

```json
{
  "settings": [
    {
      "name": "BOOKING_EMAIL",
      "type": "text",
      "label": { "tr": "Rezervasyon e-postası", "en": "Booking e-mail" },
      "required": true
    },
    {
      "name": "CURRENCY",
      "type": "select",
      "label": { "tr": "Para birimi", "en": "Currency" },
      "default": "TRY",
      "options": [
        { "value": "TRY", "label": { "tr": "Türk lirası", "en": "Turkish lira" } },
        { "value": "EUR", "label": { "tr": "Euro", "en": "Euro" } }
      ]
    },
    { "name": "PAYMENT_KEY", "type": "secret", "label": { "tr": "Ödeme anahtarı" } }
  ]
}
```

- Types: `text`, `textarea`, `number`, `toggle`, `select`, `color`, `url`,
  `secret`, and the custom code input types `dropdown` (same as `select`),
  `radio`, `checkbox`, `image`, `datetime` and `icon`. Every value reaches the
  app as a string: `"true"` or `"false"` for a toggle or a checkbox without
  options, a number such as `"12"` or `"1.5"`, a color such as `"#1a2b3c"`.
  A checkbox with `options` gives the chosen values comma separated, in option
  order (`"email,sms"`). An `image` is an `https://` address, a `datetime` an
  ISO value whose shape `datetimeMode` picks (`date`: `2026-12-31`, `time`:
  `14:30`, `datetime`, the default: `2026-12-31T14:30`), an `icon` an Iconify
  name such as `lucide:calendar`.
- `label` needs Turkish (`tr`); English (`en`) is optional. `help` takes the same
  shape.
- `select`, `dropdown` and `radio` list their `options`; a `checkbox` may. A
  checkbox option value has no comma. A `secret` has no `default` and is never
  shown again after saving.
- A `default` is written once, at install. When the owner later clears an
  optional setting (empties a text, unticks every checkbox option, removes an
  image or icon), the value is removed and the app gets no variable. So treat
  a missing variable as "not set or cleared", not as "use the default"; for a
  checkbox list, a missing variable means nothing is ticked.

#### Settings linked to the account

A setting can be linked to a value the account already has with `source`. With
nothing stored, the app reads the account's value itself at runtime
(`business.get()` or `site.theme()`), so the setting only overrides it, and a
later change to the business details or the theme reaches the app on its own.
The dashboard shows the account's current value next to the setting.

```json
{ "name": "ACCENT_COLOR", "type": "color", "label": { "tr": "Vurgu rengi" }, "source": "theme.primary" }
```

| source | setting types | the app reads | scope |
|---|---|---|---|
| `business.name` | text | `business.get()` `name` | `business:read` |
| `business.siteUrl` | url | `siteUrl`; with `sourceLocale`, that language's site root (see below) | `business:read` |
| `business.logo` | url, image | `logoUrl` | `business:read` |
| `business.summary` | text, textarea | `summary` in `sourceLocale` (default: the default language) | `business:read` |
| `theme.primary` | color | `site.theme()` `light.primary` (`rgb(R G B)`) | `site:read` |
| `theme.appearance` | select, dropdown, radio (options `light` and `dark`) | `defaultAppearance` | `site:read` |
| `theme.headingFont` | text | `fonts.heading` | `site:read` |
| `theme.bodyFont` | text | `fonts.body` | `site:read` |

- A linked setting cannot be `required`, have a `default` or be a `secret`.
- `sourceLocale` (such as `en`) only goes with `business.siteUrl` and
  `business.summary`.
- `business.get()` returns the same `siteUrl` for every language. For a
  `sourceLocale` other than `defaultLocale`, build the language's root as
  `${siteUrl}/${locale}` when `locales` lists it; the dashboard shows the same
  address. The default language's root is `siteUrl` itself.
- A stored `color` setting is `#rrggbb`, while the theme's colours arrive as
  `rgb(R G B)`; both are valid CSS colours. The dashboard shows the theme
  colour as `#rrggbb`.
- Resolve the value in the app in this order: the setting, then the account
  value, then your own default. Without the scope the account value reads as
  nothing, so the app falls back to its default.
- Names follow the rules above. Up to 30 settings.
- On your own app, `settings` changes nothing: set values with
  `marcapony app env set` as usual.

## Scripts and agents

Every command takes `--json` and prints one JSON object on stdout (progress goes
to stderr). Commands never wait for input without a terminal.

When `pull` or `proposals pull` leaves conflicts, the JSON lists them under
`conflicts.files`. Each file has its `regions`, and each region has an `id` and
the full text of `base`, `ours` (your files) and `theirs` (the incoming
version). A side is `null` when the file does not exist there. A binary file is
listed with `"binary": true` and no regions, and is left as it was.

Exit codes:

| Code | Meaning                                                |
| ---- | ------------------------------------------------------ |
| 0    | Done                                                   |
| 1    | Error                                                  |
| 2    | The environment has changes this project has not pulled |
| 3    | A pull left conflicts to resolve                       |
| 4    | Refused by Marcapony; the message says why             |
| 5    | The project is not linked                              |
| 6    | `marcapony scan` found possible secrets                |
| 7    | Not logged in, or the login expired or was revoked     |

## Staying up to date

When a newer CLI or SDK is out, `app deploy` says so in its warnings, and the
`--json` output carries the same as `notices`, each with `kind`
(`cli_update` or `sdk_update`), `current`, `latest` and the `command` that
updates it. Notices never stop a deploy.

Once a day at most, the CLI also asks npm for its latest version and prints
one line on stderr when you are behind. It never does with `--json` or in CI;
set `MARCAPONY_NO_UPDATE_CHECK=1` to turn it off. Update with
`bun add -g marcapony@latest`, or `bun add -d marcapony@latest` in a project.

Every request names the CLI version (`User-Agent` and `X-Marcapony-Cli`), and a
deploy also names the installed `marcapony-sdk` version, so the dashboard can
show what built each version.

## Configuration reference

`marcapony.json` says what the app needs; Marcapony turns it into the runtime
settings. `npx marcapony app link` writes it for a new project, and
`npx marcapony app migrate-config` moves an older file to this format.

| Field                | Required | Meaning                                                                         |
| -------------------- | -------- | ------------------------------------------------------------------------------- |
| `manifest`           | yes      | The format version, `2` or `3` (`3` adds the install bundle below)              |
| `app`                | yes      | App slug issued by the platform (written by `link`)                             |
| `build`              | yes      | Build command run before every deploy                                           |
| `server`             | no       | The built server module (default `dist/server/index.js`), exporting `{ fetch }` |
| `public.dir`         | no       | The built public files (default `dist/client`, when it exists)                  |
| `public.ignore`      | no       | Files in the public directory that are never uploaded                           |
| `routes.server`      | no       | Paths that always reach the server first, such as `/api/*`                      |
| `routes.notFound`    | no       | `spa` (serve `index.html`), `page` (serve `404.html`) or `none`                 |
| `runtime`            | no       | The Marcapony runtime version, such as `2026-12` (default: the oldest)          |
| `ignore`             | no       | Files never saved with the source, in `.gitignore` syntax; `!` re-includes      |
| `env`                | no       | Settings and secrets the app needs: `{ "NAME": { "secret", "required", "description" } }` |
| `placement`          | no       | Where the app lives: `portal` (only inside the customer portal, behind its login), `dashboard` (used by your team inside the Marcapony dashboard) or `public` (its own address, open to anyone) |
| `accounts`           | no       | Who can sign in: `portal` (the account's portal customers) or `none`; see "Sign-in" |
| `dataAccess`         | no       | Whose data the app works with: `account`, `visitor`, `customer` or `team`       |
| `apiScopes`          | no       | The API scopes the server key needs, as names or `{ "scope", "reason" }` (at most 50); see "API scopes and the owner's approval" |
| `reservationInvites` | no       | `true` when the public app is the page a reservation invite link opens; see "Reservation invite pages" |
| `browserFeatures`    | no       | Browser features the app's frame may use, such as `camera` (at most 12); see "Browser features" |
| `notifications`      | no       | The notification categories the app sends its customers; see "Notifications" |
| `permissions`        | no       | Permissions the app offers (`id`, `label`, `grants`); the owner assigns them (seller grants `products.own.*` only to a portal role) |
| `portal`             | no       | Portal menu entry: `title`, `icon`, `sortOrder`; and `summaryPath`, see "Summary on the portal's home page" |
| `signIn`             | no       | Replaced by `accounts`; still accepted for a while, with a warning              |
| `signInScreen`       | no       | Apps that use portal accounts: how the sign-in pages look for this app's visitors; see below |
| `collections`        | no       | Records the app keeps, per signed-in customer or shared; see below              |
| `settings`           | no       | What an account fills in when it installs the app from the Hub; see "Settings for installed apps" |
| `events`             | no       | What the app can say happened, for the owner's automations; see "Events and actions" |
| `actions`            | no       | What the app can be asked to do; see "Events and actions"                       |
| `actionsPath`        | no       | Where the platform sends action calls (default `/_actions`)                     |
| `segments`           | no       | Version 3: customer segment presets the owner can install; see "Automation templates" |
| `emailTemplates`     | no       | Version 3: e-mail templates the app's automation templates send                 |
| `automationTemplates`| no       | Version 3: ready-made automation rules the owner installs as drafts; see "Automation templates" |
| `libraryItems`       | no       | Version 3: components the app contributes to the business library; see "Library items" |

Add `"$schema": "./node_modules/marcapony/manifest.schema.json"` for completion
in your editor. Projects linked before this format keep working unchanged.

### Summary on the portal's home page

A portal app can offer a short summary that the owner adds to the home page of
the customer portal. The app sends data and the portal draws it in its own
style. Name a server route in `marcapony.json`:

```json
{ "placement": "portal", "portal": { "title": "Loyalty", "summaryPath": "/api/summary" } }
```

The platform sends `GET` requests to it as the signed-in customer, so
`mp.identity(request)` and `mp.forRequest(request).me` work as in any other
route. `accept-language` is the portal's language. Answer JSON:

```ts
app.get('/api/summary', async (c) => {
  const who = await mp.identity(c.req.raw)
  if (!who) return c.body(null, 204)
  return c.json({ title: 'Stamps', value: '7 / 10', text: '3 to go', path: '/card' })
})
```

Every field is optional plain text: `title` (60 characters), `value` (40),
`text` (160) and `path`, the page of the app that the card opens. The card
needs a `value` or a `text`: a `title` alone counts as nothing to show. A `path`
that does not start with `/` is ignored. Answer 204 when there is nothing to
show. The block is left out when the app takes longer than 3 seconds, fails, or
answers something else or more than 8 KB.

### Automation templates

Version 3 of `marcapony.json` lets an app offer ready-made automation rules.
The owner installs one from the automations page; the install creates the rule
as a paused draft, together with the customer segments and e-mail templates it
names, and nothing is sent until the owner turns the rule on. A deploy only
stores the templates with the version: it never creates anything in the
account. `npx marcapony app migrate-config` moves a version 2 file to version 3.

```json
{
  "manifest": 3,
  "segments": [
    {
      "key": "lapsed-customers",
      "name": { "tr": "Uzun süredir gelmeyenler", "en": "Lapsed customers" },
      "params": [
        { "name": "lapseDays", "type": "number", "integer": true, "min": 7, "default": 21, "label": { "tr": "Gün", "en": "Days" } }
      ],
      "rules": {
        "match": "all",
        "conditions": [
          { "field": "lastVisitAt", "op": "notWithinDays", "value": "{{params.lapseDays}}" },
          { "field": "marketingConsent", "op": "eq", "value": true }
        ]
      }
    }
  ],
  "emailTemplates": [
    {
      "key": "win-back",
      "name": { "tr": "Geri kazanma", "en": "Win-back" },
      "versions": [
        { "locale": "tr", "subject": "Sizi özledik", "html": "<p>{{params.offerText}}</p><p><a href=\"{{optOutUrl}}\">Bu e-postaları almak istemiyorum</a></p>" }
      ]
    }
  ],
  "automationTemplates": [
    {
      "key": "win-back",
      "title": { "tr": "Geri kazanma", "en": "Win-back" },
      "commercial": true,
      "requires": { "capabilities": ["visit_source"] },
      "params": [
        { "name": "lapseDays", "type": "number", "integer": true, "min": 7, "default": 21, "label": { "tr": "Gün", "en": "Days" } },
        { "name": "offerText", "type": "text", "label": { "tr": "Teklif", "en": "Offer" } }
      ],
      "segments": ["lapsed-customers"],
      "emailTemplates": ["win-back"],
      "rule": {
        "name": { "tr": "{{params.lapseDays}} gün gelmeyenlere teklif", "en": "Offer after {{params.lapseDays}} days" },
        "trigger": { "type": "event", "events": ["segment.entered"], "segment": "lapsed-customers" },
        "actions": [{ "type": "send_email", "config": { "emailTemplate": "win-back", "to": "contact" } }]
      }
    }
  ]
}
```

- **Parameters** (`params`) are what the owner fills in at install: `text`,
  `textarea`, `number`, `toggle` or `select`, with a label and an optional
  default. A body reads one as `{{params.<name>}}`. In e-mail HTML the value is
  escaped; a text value may not contain `{` or `}`.
- **The rule** is an automation rule, with four differences: its name is
  localized, a `segment.entered` trigger names a segment by `segment` key, the
  app's own events are listed by name in `appEvents`, and `send_email` names an
  e-mail template by `emailTemplate` key. `run_app_action` calls the app's own
  actions and leaves out `appId`. The steps are `send_email`, `notify`, `wait`,
  `continue_if` and `run_app_action`.
  A mail goes to the contact, the business, or a fixed `address` that is
  exactly one required text param without a default, so the owner types it;
  attachments, protected step outputs and coupons are not available.
- **`requires`** names what the rule needs: `business: ["googleReviewUrl"]`
  (the install form asks for it) and `capabilities: ["visit_source"]` (bookings
  or an app that records visits; without it the template is unavailable).
- **`commercial: true`** marks a commercial message. The rule then starts on
  an event that names a person, mails that person (`"to": "contact"`), and
  every version of the mail prints `{{optOutUrl}}`. It reaches only people who
  agreed to receive the business's e-mails, and the owner cannot switch the
  flag off.
- Installed rules, segments and e-mail templates count against the package
  like ones the owner makes. Uninstalling the app pauses its rules and removes
  what nothing else uses.

`marcapony app deploy` checks the keys, the placeholders and the commercial
rules before the build; Marcapony checks the rule itself at deploy and again at
install.

### Library items

Version 3 of `marcapony.json` lets an app contribute components to the
account's business library. The owner places one on any page like any other
library item, and it takes the site's theme. An item reaches the site through
the owner's publish, never on its own.

```json
{
  "manifest": 3,
  "libraryItems": [
    { "key": "price-list", "title": { "tr": "Fiyat listesi", "en": "Price list" } }
  ]
}
```

- **`key`**: lowercase letters, digits and `-`, unique, at most 48
  characters. **`title`**: the name in the library, `tr` required. At most 20
  items.
- **An item the app writes** (no `component`) is filled in per account by the
  app's server with `mp.libraryItems.write(key, { sourceJsx, sourceCss,
  inputs, previewInputs })` from `marcapony-sdk`. Declaring one gives the
  app's key the `library:write` permission on the next deploy. For an app of
  the account's own, a deploy of the primary environment also reserves every
  new key as an item in the business library, and prints the keys it
  reserved; there is no separate step. If reserving fails, the deploy still
  goes live and prints a warning, and "Apply" on the app page retries it. The
  write works from the server of an account-wide app on its primary
  environment. Until the first write the item is a placeholder that the owner
  can already place and that shows nothing on the live site.
- **In test mode** a write is applied for real: the item gets the version and
  the drafts of the sections placed from it are updated, so you see the
  component in the page builder. It never goes live on its own, and the
  dashboard marks the item as written in test mode until a live-mode write
  replaces it.
- **A packaged item** (`"component": "library/<key>"`) ships with the app.
  Only a Marcapony listing may package one; for an app of your own the
  platform refuses `component` before the build, because its items are
  written per account. The folder holds:

  | File                         | Required | Limit  |
  | ---------------------------- | -------- | ------ |
  | `library/<key>/component.jsx` | yes     | 200 KB |
  | `library/<key>/component.css` | yes (may be empty) | 100 KB |
  | `library/<key>/inputs.json`   | yes, at most 50 inputs | 100 KB |
  | `library/<key>/preview.json`  | with `"previewInputs": "library/<key>/preview.json"` | 100 KB |

  `inputs.json` lists the component's typed inputs in the library item input
  format (`[{ "key": "title", "type": "text", "label": "Title", "value":
  "Prices" }]`); `preview.json` holds input values for the library thumbnail.

`marcapony app deploy` checks the items and reads the packaged files before the
build: every required file is there, under its limit, UTF-8 text, and the JSON
files parse. It sends them with the deployment, where they count in the
bundle hash. In an app that packages a component, `library/` is never
uploaded as public files, even when the public directory contains it. Marcapony lints and compiles every version
before it reaches an account.

### Sign-in

`placement` says where an app lives and `accounts` says who can sign in to it.
With `"accounts": "customers"` the account's customers can sign in (the
account needs Üyelik, its customer accounts, switched on). `"portal"` is the
older name for the same value and is still accepted.

| `placement` | `accounts`             | What it means |
| ----------- | ---------------------- | ------------- |
| `public`    | `none` or left out     | Open to anyone on its own address; nobody signs in |
| `public`    | `customers`            | Open to anyone on its own address; a visitor may sign in with a portal account. `dataAccess` is `customer`. The app is not listed in the portal or opened inside it |
| `portal`    | `customers` or left out | Only inside the customer portal; sign-in is always required |
| `dashboard` | not allowed            | The team signs in to the dashboard |

A game that anyone can play and that keeps a signed-in player's progress is a
public app with portal accounts:

```json
{
  "runtime": "2026-12",
  "placement": "public",
  "accounts": "customers",
  "dataAccess": "customer",
  "signInScreen": {
    "title": { "en": "Welcome back", "tr": "Tekrar hoş geldin" },
    "text": "Sign in to keep your score.",
    "logo": "/logo.svg",
    "layout": "split-left",
    "background": { "type": "image", "image": "/sign-in.jpg", "overlay": 40 }
  }
}
```

- On a public app with portal accounts, sign-in is always optional. A visitor
  who is not signed in gets no identity; after they sign in, the same requests
  carry one. Sign them in from the app with `marcapony-sdk/browser` (see the
  SDK's README), or send them to the portal's sign-in page. The owner decides on
  the app's page in the dashboard which customers the app may identify.
- From runtime `2026-12` on, paths under `/_marcapony/` on the app's address
  belong to the platform (the sign-in routes live there) and never reach the
  app. Older runtimes keep every path and have no such routes.
- `signInScreen` styles the portal's sign-in, registration and password pages
  for a visitor who was sent there from this app. It holds values only: `title`
  (at most 60 characters) and `text` (at most 300), each a text or one text per
  language; `logo`; `layout` (`centered`, `split-left` or `split-right`); and
  `background` (`type` is `none`, `solid`, `gradient` or `image`, with `from`,
  `to` and `angle` for colours given as three channels such as `"126 34 206"`,
  and `image` plus `overlay`, 0 to 100, for a picture). `logo` and
  `background.image` are paths in the app's public files. The portal's colours, fonts and form fields
  stay as the business set them, and the owner can switch the app's screen off
  on the app's page in the dashboard. It needs an app that uses portal accounts.
- `signIn` is replaced by `accounts`. The platform still accepts it for a while
  and `marcapony app deploy` prints a warning: a portal app always requires
  sign-in, and a public app with portal accounts always makes it optional.
  `"signIn": "required"` on a public app is refused. An app that had
  `"placement": "portal"` with `"signIn": "optional"` to be open to everyone is
  now `"placement": "public"` with `"accounts": "customers"`. The platform moves
  existing apps like this one there; change `marcapony.json` to match once the
  app's page in the dashboard shows it. A deploy does not move an app out of
  the portal (that is a request the owner approves on the app's page), so keep
  `signIn` in the file until then.

A mistake in these fields stops `marcapony app deploy` before the build.

### Apps in the Marcapony dashboard

`"placement": "dashboard"` makes the app a tool for your account's team. It is
opened inside the Marcapony dashboard, has no public address, and works with
team data, so `dataAccess` is `team` and its permissions are the ones the owner
gives to team members. The team signs in to the dashboard, so `accounts`,
`signIn`, `signInScreen` and `portal` are refused for it, and so is
`reservationInvites`. A deploy can move an app from `portal` with team data to
`dashboard`; an app that is public cannot move to the dashboard, and a
dashboard app cannot move out of it.

```json
{
  "manifest": 2,
  "app": "orders",
  "build": "bun run build",
  "placement": "dashboard",
  "dataAccess": "team",
  "permissions": [
    { "id": "view", "label": "View orders", "grants": ["orders.read"] }
  ]
}
```

In the browser, `marcapony-sdk/host` follows the dashboard's theme and talks to
the dashboard around the app, and `marcapony-sdk/ui.css` is a style kit with the
dashboard's tokens (see the SDK's README). When a dashboard app is deployed the
platform checks its styles and refuses fixed colours, gradients, glass and blur,
side stripes, uppercase micro-labels and external fonts. The
`AGENTS.md` block that `marcapony app link` writes lists the style rules.
`create-marcapony-app --template dashboard` starts from a working example.

### Reservation invite pages

An app that owns the page a reservation invite link opens declares it with
`"reservationInvites": true`. Only public apps can be invite pages (a deploy
with `"placement": "portal"` or `"dashboard"` and this field is refused before the build). The deploy sends the declaration; without it the
business cannot choose the app as the invite page, even when its key holds the
`reservation-invites:use` permission. The invite token arrives in the address
fragment (`https://<app address>/#invite=<token>`): the app reads it in the
browser, passes it to its server, and the server calls
`mp.reservationInvites.get(token)` and `mp.reservationInvites.book(...)` (see
the SDK README). The declaration belongs to the deployed version, so every
deploy must carry `"reservationInvites": true`; a deploy that leaves it out
turns the invite page off.

### Browser features

The portal and the dashboard show an app in a frame, and a frame gets a browser
feature such as the camera only when the page around it allows it. Declare what
the app uses in `browserFeatures`, as names or with a short reason the owner
reads:

```jsonc
{
  "browserFeatures": [
    "fullscreen",
    { "feature": "camera", "reason": { "tr": "Müşterinin QR kodunu okumak için", "en": "To scan the customer's QR code" } }
  ]
}
```

- Given at deploy: `fullscreen`, `clipboard-write`, `web-share`,
  `screen-wake-lock`.
- Given after the business owner approves them on the app's page in the
  dashboard (a request, like a scope): `camera`, `microphone`, `geolocation`,
  `display-capture`, `clipboard-read`, `payment`,
  `publickey-credentials-get`, `storage-access`. The browser's own prompt
  then names the business's site, not the app. A version that asks for more
  waits for the owner; what the app had stays.
- Refused before the build: `notifications` (browsers never let a framed app
  ask; use `host.requestNotifications()` from `marcapony-sdk/host` and the
  `notifications` field) and hardware (`usb`, `serial`, `hid`, `bluetooth`,
  `midi`).
- Each feature is allowed for the app's own address only. At most 12, each
  once; a reason has at most 200 characters per language, and a blank one
  is left out. Needs manifest 2 or 3 and a platform release that is not live
  yet.
- The frame gets the features of the live version only: a version that
  leaves the field out gets none.

**Moving an existing portal app.** Until this release every portal app got
the camera from the portal. The version that is live when the release comes
keeps it, but the next one you deploy gets only what its `browserFeatures`
names. A portal app that uses the camera (a QR scanner, say) adds `"camera"`
before its next deploy; it is granted again without a new approval.

The deploy prints a waiting feature as `browser feature camera ("…")` under
"Waiting for the owner's approval".

### Notifications

An app that works with its customers declares the notifications its server
sends with `mp.notifications.send()` (see the SDK README). Each category is a
switch the customer has in the portal's settings:

```jsonc
{
  "dataAccess": "customer",
  "apiScopes": ["notifications:send"],
  "notifications": {
    "categories": [
      {
        "id": "reward",
        "label": { "tr": "Ödülün hazır olduğunda", "en": "When your reward is ready" },
        "kind": "transactional",
        "emailFallback": true
      }
    ]
  }
}
```

- 1 to 10 categories. `id` is 2 to 32 of `a-z`, `0-9` and `_`, starting with a
  letter, and is what the server sends with. `label.tr` is required; each
  label has at most 60 characters.
- `kind` is `transactional`: about something the customer did or has with the
  business (a reward, a booking, an order). Marketing notifications are
  refused.
- `emailFallback: true` sends one e-mail instead when the customer has no
  working push subscription and has not opened the notification in the portal
  within two hours.
- The app needs `"dataAccess": "customer"` and the `notifications:send` scope
  in `apiScopes`, which the business owner approves on the app's page. The CLI
  refuses the block before the build when either is missing, and the scope
  alone on an app without customer data access.
- In the browser, ask the customer with `host.requestNotifications({ category })`
  from `marcapony-sdk/host`: the portal shows its own card and the browser's
  prompt.
- Needs manifest 2 or 3 and a platform release that is not live yet.

### Events and actions

An app can tell the business that something happened (an event) and can be
asked to do something (an action). Both are declared here, so the automation
builder knows them before the app has ever run. They need a platform release
that is not live yet; until then a deploy that declares them is refused.

```json
{
  "permissions": [{ "id": "points.manage", "label": "Manage points" }],
  "events": [
    {
      "name": "prize_won",
      "label": "Prize won",
      "description": "A visitor spun the wheel and won a prize.",
      "fields": [
        { "key": "prize", "label": "Prize", "type": "string" },
        { "key": "customerEmail", "label": "E-mail", "type": "string" }
      ]
    }
  ],
  "actions": [
    {
      "name": "add_points",
      "label": "Add points",
      "description": "Adds loyalty points to a customer.",
      "effect": "write",
      "callers": ["automation", "agent"],
      "permission": "points.manage",
      "input": [
        { "key": "customerEmail", "label": "E-mail", "type": "string", "required": true },
        { "key": "points", "label": "Points", "type": "number", "required": true }
      ],
      "output": [{ "key": "balance", "label": "Balance", "type": "number" }],
      "emits": ["prize_won"]
    }
  ],
  "actionsPath": "/_actions"
}
```

- `name`: lower case letters, digits and underscores, starting with a letter,
  unique in its list. At most 20 events and 20 actions.
- `label` (at most 80 characters) is what the owner sees. `description` (at
  most 500) is optional on an event and required on an action: the automation
  builder and an AI assistant read it to decide when to call the action.
- `fields`, `input` and `output`: at most 20 entries each, with a `key`
  (letters, digits and underscores), a `label` and a `type` of `string`,
  `number`, `boolean` or `date`. No nested values. An input may be
  `"required": true`.
- `effect`: `read` for an action that changes nothing, `write` for one that
  does. An AI assistant asks the person before a `write`.
- `callers`: who may call the action, any of `automation` (a step of the
  owner's automations), `agent` (the owner's AI assistant) and `member` (a team
  member, from the dashboard). `["automation"]` when omitted.
- `permission`: one of the ids under `permissions`. On a team app, a person
  needs it to call the action.
- `emits`: optional, the names of the app's own events (under `events`) that
  the action may emit while it runs. The owner's account map shows the link as
  "may emit" until an emit made inside the action is seen. Needs a platform
  release that is not live yet: until it is, a manifest with `emits` passes
  `marcapony` checks but is refused at deploy.
- `actionsPath`: where the platform sends the calls, as
  `POST <actionsPath>/<action>`. Plain segments of letters, digits, `-` and
  `_`, without a trailing slash, and not under `/_marcapony/`. List it
  under `routes.server` (for example `/_actions/*`) so the calls always reach
  the server.

#### Events about a customer

An event may say which of its fields holds the customer's id (`customer`) and
which holds the portal user who did it (`recordedBy`). Each names one of the
event's own fields, and that field must be of type `string`. Both are
optional. They need a platform release that is not live yet: until it is, a
manifest with either key passes `marcapony` checks but is refused at deploy.

```json
{
  "events": [
    {
      "name": "visit_recorded",
      "label": "Visit",
      "description": "A staff member scanned the customer's card at the till.",
      "customer": "customerId",
      "recordedBy": "staffUserId",
      "fields": [
        { "key": "customerId", "label": "Customer", "type": "string" },
        { "key": "staffUserId", "label": "Recorded by", "type": "string" },
        { "key": "branch", "label": "Branch", "type": "string" }
      ]
    }
  ]
}
```

- When an event names `customer`, the platform also writes it to that
  customer's event log. An emit is refused when the customer field is missing
  or does not hold a customer of the account.
- When an event names `recordedBy`, an emit is refused when that field does
  not hold a portal user of the account.
- In test mode an emit of such an event is stored as a test row, kept for 7
  days, and starts no automation. The call still answers `{ ignored: 'test' }`
  without an `id`.
- The emit itself does not change: the app still calls
  `mp.events.emit(name, data)` with the ids in `data`.

The app's server emits an event with `mp.events.emit(name, data)` and answers
action calls with `actionsHandler`; both are in the SDK's README. An event
from a test environment, or from an app in test mode, starts no automation.

A mistake in these fields stops `marcapony app deploy` before the build.

### Collections

An app with `"dataAccess": "customer"` (a portal app, or a public app with
`"accounts": "customers"`) can keep its own JSON records for each signed-in
customer. Declare the collections, deploy, and use them through
`mp.forRequest(request).me.records(name)` in the SDK:

```json
{
  "dataAccess": "customer",
  "permissions": [
    {
      "id": "journal",
      "label": "Keep a journal",
      "grants": ["records.own.read", "records.own.write"]
    }
  ],
  "collections": [
    {
      "name": "entries",
      "read": "own",
      "write": "own",
      "maxRows": 2000,
      "indexes": [
        { "field": "status", "type": "string" },
        { "field": "loggedAt", "type": "date" }
      ]
    }
  ]
}
```

- A customer reaches their records only with a permission that grants
  `records.own.read` (reads) or `records.own.write` (writes). Declare one under
  `permissions`, then give it to customers on the app's page in the dashboard.
  Without it every records call answers 403.
- `name`: lower case letters, digits and underscores. At most 16 collections.
- `read` and `write` are `own` on a customer collection (the default
  `scope`): a record belongs to the customer who wrote it.
- `maxRows`: how many records one customer may hold (1 to 10,000, default 1,000).
- `indexes`: up to 4 top-level fields a list can filter and order by, each a
  `string`, `number`, `date` or `boolean`. An index added to a collection that
  already holds records is filled in the background and answers
  `index_building` until it is ready. To change an index's type, remove it in
  one deploy and add it again in the next.
- Each environment has its own records, so a test environment never touches
  production's. A deploy never deletes records: a collection you stop declaring
  goes offline at once and is kept for 30 days, and declaring it again brings
  it back. Leaving `collections` out changes nothing.

#### Account collections

Data that belongs to the business rather than to one app (exchange rates, a
menu, a price list) is better kept in an account collection: you define it once
in the dashboard's Veriler page, automations fill it, and any app binds it by
name instead of declaring it:

```json
{
  "collections": [
    { "name": "rates", "from": "account", "access": "read" },
    { "name": "menu", "from": "account", "access": "write", "as": "todays_menu" }
  ]
}
```

- `access`: `read`, or `write` when the app is one of the collection's writers
  (`team` on a team app, `server` on an app with its own server). The first
  deploy with a write binding needs a person's approval on the app page.
- `as`: the name your code uses (`mp.records('todays_menu')`); defaults to
  `name`. Names must be unique across references and your own collections.
- The collection's own `read` rule decides who sees it: `public`, `customers`
  (customer apps) or `team` (team apps). A deploy is refused when the app's
  audience cannot read it, or when the account has no collection of that name.
- A `public` collection needs no grant. A `customers` or `team` one is read
  through `mp.forRequest(request).records(name)` and needs a permission that
  grants `records.shared.read` (customers) or `records.shared.team.read`
  (members); a team write needs `records.shared.team.write`. Without it the
  call answers 403.
- Production reads and writes the live copy; every other environment the test
  copy. Republishing an app never changes the data.

#### Shared collections (inline, no longer accepted)

Marcapony now refuses a deploy that declares a collection with
`"scope": "shared"`, answering `collection_moved_to_account`, and the CLI
reports it before the build: create the
collection in Veriler and bind it as an account collection (above). Existing
shared collections were moved to the account, and an app deployed before keeps
working. The rest of this section describes the old form for reading older
manifests.

A collection with `"scope": "shared"` keeps records that belong to the app,
not to one customer: a price list, today's menu, a schedule. Use it through
`mp.records(name)` in the SDK, or `mp.forRequest(request).records(name)` to
act as the signed-in person.

```json
{
  "collections": [
    {
      "name": "menu",
      "scope": "shared",
      "read": "public",
      "write": ["team"],
      "maxRows": 200
    }
  ]
}
```

- `read`: `public` (anyone the app serves, no grant needed) or `signed_in` (a
  signed-in customer with `records.shared.read`, or a team member with
  `records.shared.team.read`).
- `write`: the writers, at least one of `feed` (an automation that fills the
  collection), `team` (a member of a team app with
  `records.shared.team.write`) and `server` (the app's key without a signed-in
  person, for writes from your own server). Customers and visitors never write
  a shared collection.
- What each app may use depends on its `dataAccess`:

  | `dataAccess`           | `read`                 | `write`                    |
  | ---------------------- | ---------------------- | -------------------------- |
  | `account`, `visitor`   | `public`               | `feed`, `server`           |
  | `customer`             | `public`, `signed_in`  | `feed`, `server`           |
  | `team`                 | `public`, `signed_in`  | `feed`, `team`, `server`   |

- `maxRows` caps the whole collection.
- A collection's scope never changes: to switch, declare a collection under a
  new name.
- Every reader of the app can see a shared collection. Never put personal data
  in one. A customer's erasure does not touch it.
- A change can take up to a minute to show to readers without a signed-in
  person.

The CLI checks the declaration before the build and lists every problem.

The source ignore rules apply in this order, and a later one can re-include
with `!` what an earlier one excluded: your `.gitignore` files and
`.git/info/exclude`, then `ignore` in `marcapony.json`. Dependencies, the
build output and credential files are never saved, whatever the rules say.
`npx marcapony app source --dry-run` lists what the next deploy saves and why
each other file is skipped.

The app runs in the Marcapony runtime: a standard fetch handler, no file
system at request time and limited CPU time per request. Prefer web APIs
(`fetch`, `Request`, `Response`, `crypto`) over Node built-ins.

Published apps keep **no storage of their own** — a bundle may not declare
storage bindings. Anything that has to persist lives in Marcapony, which the
supplied key already reaches.

## Options

| Flag               | Meaning                                               |
| ------------------ | ----------------------------------------------------- |
| `--code <code>`    | Pairing code (link only; prompted when omitted)       |
| `--ci`             | Make a key for a CI pipeline (link only)              |
| `--cwd <dir>`      | Project directory (defaults to the current directory) |
| `--message <text>` | Version message saved with the source (deploy only)   |
| `--no-source`      | Do not save the project source with this deploy       |
| `--force`          | Deploy over changes you have not pulled (deploy only) |
| `--direct`         | Use a one-time direct deploy allowed on the app page (deploy only) |
| `--patch`          | Print the remote changes as a patch (pull only)       |
| `--check`          | Run the build after a pull (pull only)                |
| `--yes`            | Never ask (pull and proposals pull)                   |
| `--env <name>`     | The environment a remote pushes to (app remote add)   |
| `--name <remote>`  | The git remote's name (app remote; default `marcapony`) |
| `--json`           | Print the result as JSON                              |

Requires Node 20+ or Bun.

## License

Proprietary — free to install and run for building and deploying your own apps
on Marcapony, not to redistribute or fork. See [LICENSE.md](./LICENSE.md).
