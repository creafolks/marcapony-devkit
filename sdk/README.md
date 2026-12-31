# marcapony-sdk

Official TypeScript client for the Marcapony external API (`/ext/v1`). Zero
runtime dependencies; runs anywhere `fetch` does (Cloudflare Workers, Node ≥20,
Bun, Deno).

## Install

```sh
npm install marcapony-sdk@~0.9.0
```

The SDK is 0.x, so a minor release may contain breaking changes. Pin a minor
range (`~0.9.0`) and read [CHANGELOG.md](./CHANGELOG.md) before upgrading.

## Quickstart

```ts
import { createClient } from 'marcapony-sdk'

const mp = createClient({ apiKey: process.env.MARCAPONY_API_KEY! })

const link = await mp.paymentLinks.create(
  {
    title: 'Order #1042',
    amount: 250,
    currency: 'TRY',
    successUrl: 'https://example.com/thanks',
  },
  { idempotencyKey: 'order-1042' },
)
console.log(link.paymentUrl)
```

Amounts and prices are numbers in the currency's major unit (`250` is 250.00
TRY), never minor units. Order costs are always computed on the server from the
catalog; payment links are the one call that takes a free amount, which is why
the key must stay on your backend.

## Keys and scopes

Register your app under **My Apps** in the Marcapony dashboard, then run
`npx marcapony app link`. Declare the scopes the app's server calls need in
`apiScopes` in `marcapony.json` (see the `marcapony` CLI's README). Each deploy
grants the scopes that only read published storefront data at once; every
other scope becomes a request the business owner approves on the app's page in
the dashboard. Until then a call that needs it throws `ScopePendingError`.
`app link` writes an app key
(`mpk_...`) into `.dev.vars` and adds that file to `.gitignore`; never commit
it. If a key leaks, revoke it in the dashboard and run `npx marcapony app link` again.

The client refuses to run with a secret key in a browser. Call the API from
your backend (`dangerouslyAllowBrowser: true` exists, but a key in a bundle is
public).

## Lists and pagination

Paginated lists return `{ data, meta: { page, perPage, total } }`:

```ts
for (let page = 1; ; page++) {
  const { data, meta } = await mp.products.list({ page, perPage: 50 })
  handle(data)
  if (page * meta.perPage >= meta.total) break
}
```

## Test mode

A new app starts in test mode: reads return real data, writes are not saved.
A create or update then resolves to its input echoed back with an id and
`simulated: true`, without server-computed fields such as `paymentUrl`:

```ts
const link = await mp.paymentLinks.create(input, { idempotencyKey })
if (link.simulated) return showNothingToPay()
sendToCustomer(link.paymentUrl)
```

The owner turns test mode off in the dashboard.

## Errors, retries and rate limits

Every non-2xx response throws a subclass of `MarcaponyError` with `status`,
`code`, `fields` and `details` (what the platform sent beyond the message, or
null): `ValidationError`, `InsufficientScopeError`,
`PermissionDeniedError`, `NotFoundError`, `ConflictError`, `InviteExpiredError`,
`InviteCodeInvalidError`, `InviteCodeExpiredError`, `VerificationRequiredError`,
`RateLimitError`,
`TierLimitError`, `PluginRequiredError`, `UnauthorizedError`, `ServerError`.
`InsufficientScopeError` also carries `scope`, the scope the key lacks (for
example `"availability:read"`), so the app can tell the owner which permission
to turn on in the panel; it is null when the platform did not name one.
`ScopePendingError` (a subclass of `InsufficientScopeError`) means the app
declared the scope in `apiScopes` and the owner has not approved it yet: the
owner approves it on the app's page in the dashboard, and the call then works
without a new deploy. In test mode a write whose scope is pending is still
simulated and comes back with `scopePending: true`.
`tier_limit_exceeded` and `plugin_required` are permanent for the current plan;
do not retry them.

GETs retry on 429, 5xx and network errors (2 retries by default, backoff with
jitter, `Retry-After` honored up to 60 s). POSTs retry only with
`{ idempotencyKey }`; the server replays the first response for the same key
for 48 hours. Use a stable key derived from what you are charging for, and
reconcile money movement on your side.

Requests are rate limited per key (and per signed-in person for `forRequest()`
calls). A 429 raises `RateLimitError`, with `retryAfter` in seconds, once the
SDK's own retries are used up.

Record ids are percent-encoded into the path, and an empty, `.` or `..` id
throws before any request is sent.

## Options

| Option       | Default                            |                                          |
| ------------ | ---------------------------------- | ---------------------------------------- |
| `baseUrl`    | `https://api.marcapony.com/ext/v1` | Override the API root                    |
| `timeoutMs`  | `30000`                            | Per-request timeout                      |
| `maxRetries` | `2`                                | Idempotent requests only                 |
| `fetch`      | `globalThis.fetch`                 | Override for tests or instrumentation    |
| `appId`      | none                               | `env.MARCAPONY_APP_ID`; for `identity()` |

## Signed-in visitors and team members

An app that uses portal accounts (`"accounts": "customers"` on a public app, or an
app in the customer portal) receives a signed identity on every request from a
signed-in person, and so does an app in the Marcapony dashboard. Read it with `identity()` and make calls on their behalf
through `forRequest()`, created per request and never cached in module scope.

```ts
const mp = createClient({
  apiKey: env.MARCAPONY_API_KEY,
  appId: env.MARCAPONY_APP_ID,
})
const who = await mp.identity(request) // null when nobody is signed in
if (!who) return new Response('Please sign in', { status: 401 })
const bookings = await mp.forRequest(request).me.reservations.list()
```

When a team member opens the app from the dashboard, `who.kind` is `'member'`
and the account groups apply instead of `me`:

```ts
await mp.forRequest(request).reservations.updateStatus(id, { status: 'approved' })
```

| Client                       | Calls                                                                                                                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `forRequest(request).me`     | `profile.get`, `reservations.list/get/create/cancel`, `orders.list/get`, `paymentLinks.list/get`, `deals.list/get/create`, `quotes.list/get`, `formSubmissions.list` (metadata only), `records(name)`, and for a marketplace seller `products.list/get/create/update/variants/setVariants/submit/unpublish/delete` and `media.upload` |
| `forRequest(request)` member | `reservations.list/get/create/updateStatus`, `availabilityBlocks.list`, `orders.list/get`, `customers.list/get`, `products.*`, `categories.list`, `variantTypes.list` |
| `forRequest(request).staff`  | `customerPass.verify`, `customers.search`, `customerRecords(customerId)(name).get/list/put` (a staff member of the business, see below) |

- `identity()` is for display; the platform enforces access on every call.
  `who.can(id)` checks a permission from your `marcapony.json`, and
  `who.preview` is true while the owner previews the app (writes are simulated),
  and `who.surface` is `'dashboard'` for a team member using the app inside the
  Marcapony dashboard and `'portal'` otherwise. `who.username` is the
  customer's username on the account, or null (always null for a team member).
- A customer-facing app without an identity gets 403 `identity_required`
  (`PermissionDeniedError`) on customer data, even with the scope.
- Never read, log or forward the identity header or the portal cookie.
- Locally there is no identity: `identity()` throws without `appId` and returns
  null with it, and `forRequest()` throws `UnauthorizedError`. Test portal and
  team flows on the deployed app from the dashboard.

## Apps in the Marcapony dashboard

An app with `"placement": "dashboard"` in `marcapony.json` is used by your
account's team inside the Marcapony dashboard. It has no public address and
works with team data. The SDK has two browser pieces for it.

`marcapony-sdk/host` talks to the page that frames the app: the dashboard
for a team app, the customer portal for a portal app.

```ts
import { connectHost } from 'marcapony-sdk/host'

const host = connectHost()
host.applyTheme() // follows the host's theme and its light or dark choice
host.trackLocation() // the host's address follows the app's path
host.setTitle('Orders')

if (await host.confirm({ title: 'Delete order?', body: 'This cannot be undone.', destructive: true })) {
  host.toast('success', 'Deleted')
}
```

| Call                                          | What it does                                                                              |
| --------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `host.surface`, `host.theme`, `host.locale`   | Where the app is shown (`'dashboard'`, `'portal'`, `'site'` or `'standalone'`), `'light'` or `'dark'`, `'tr'` or `'en'` |
| `host.onChange(callback)`                     | Runs when one of those changes; returns a function that stops listening                   |
| `host.bridgeVersion`, `host.capabilities()`   | The bridge version the host speaks (0 without a host) and what it can do: `'toast'`, `'confirm'`, `'open'`, `'open-tab'`, `'notifications'`, `'go'`, `'viewport'` |
| `host.applyTheme(element?)`                   | Writes the host's theme onto CSS variables and toggles the `dark` class on the element (the page root by default); it keeps following changes |
| `host.visible`, `host.onVisibility(callback)` | Whether the app is on screen. The portal keeps recently used apps loaded in hidden frames, which get no `visibilitychange`: release the camera or pause media on `false`, refresh on `true` |
| `host.setTitle(title)`                        | The title the host shows for the app                                                      |
| `host.trackLocation()`                        | Reports the app's path (pathname and query, never the fragment) now and after every history change, so reload, back and a shared link keep the page; returns a function that stops it |
| `host.reportLocation(path)`                   | Reports one path yourself. Throws a `TypeError` for a path that fails the path rule        |
| `host.onGo(callback)`                         | The host asks the app to move to a path (a menu link, a new `?p=`): navigate with your router instead of a reload |
| `host.navigate(path)`                         | The version 1 name of `reportLocation`; it logs and drops a bad path instead of throwing  |
| `host.toast(level, message)`                  | A toast in the host (`'info'`, `'success'` or `'error'`)                                  |
| `host.confirm({ title, body, confirmLabel?, destructive? })` | The host's own dialog; resolves `true` or `false`                          |
| `host.open({ kind, id })`                     | Opens a `'customer'`, `'order'`, `'reservation'` or `'product'` on its dashboard page     |
| `host.openInNewTab(path?)`                    | Opens a path of the app (the current one by default) in a tab of its own, through the host; resolves `'opened'`, `'blocked'` or `'unsupported'` |
| `host.openExternal(url)`                      | Opens an `https` page outside the app (a payment link) in a new tab with `noopener`       |
| `host.requestNotifications({ category })`     | Asks the customer to turn on notifications of one of the app's categories (see below)     |
| `host.viewport`, `host.onViewport(callback)`  | The visible height the frame gets and whether a keyboard is open, for a bar fixed to the bottom |
| `host.askMarco(prompt)`                       | Puts a prompt in Marco's message box; the person still sends it (dashboard only)          |
| `host.reportIdentity(signedIn)`               | Tells the dashboard the app has no identity, so it can offer to open the app in its own tab |

Outside a frame (the app opened on its own, or in a test) there is no host:
every call does nothing and `confirm` uses the browser's own dialog. Inside a
frame a call reaches the host only when the host lists it in
`capabilities()`. Where it cannot ask, `confirm` resolves `false` at once,
because a framed page cannot open the browser's dialog: draw your own dialog
there. The dashboard is trusted only from its own origins, and messages the
app sends go to the page that framed it, never to every origin.

Call `openInNewTab`, `openExternal` and `requestNotifications` from a click:
the browser lets a new tab or a permission prompt through only right after
the person did something. When the browser still blocks the tab, the host
answers `'blocked'` and shows its own button for it. A tab has its own
cookies, so the host starts the app there with a new sign-in of the same
person. A payment opened with `openExternal` has no way back to the frame:
check the payment on your server when `onVisibility` says the app is visible
again.

Paths follow one rule, the same in the SDK and in every host
(`isSafeAppPath` and `appPathProblem` in `marcapony-sdk/host-protocol`): a
path starts with `/`, has at most 1,000 characters, no `//` anywhere (a
query included: encode an address you carry in one), no backslash and no
control character, and its path part has no `.` or `..` segment and no
`%2e`, `%2f` or `%5c`. Never put a secret in a reported path: the host
shows it in its address bar.

### Notifications from the browser

A framed app can never ask the browser for notification permission, so the
portal asks for it:

```ts
const result = await host.requestNotifications({ category: 'reward' })
// 'granted' | 'denied' | 'unsupported' | 'needs_install'
```

The portal shows its own card with the app's name and the category's label,
then the browser's prompt. `'needs_install'` means the customer is on an
iPhone or iPad in a browser tab, where notifications work only after the
portal is added to the Home Screen; the portal's card explains that.
`'unsupported'` means the browser has no notifications, or the host cannot
ask (outside the portal). Pass `optInUrl`, the portal's notification page,
to open it in a new tab there. The category must be declared in
`marcapony.json`; the server sends with `mp.notifications.send()`.

### The protocol

`marcapony-sdk/host-protocol` holds the messages, with no dependencies, so a
host and an app agree on them. `connectHost()` speaks it for you.

| Direction | Type | Payload |
|---|---|---|
| app → host | `mp:ready` | `{ bridge?: 2 }` (no field = version 1) |
| host → app | `mp:init` | `{ surface: 'portal' \| 'panel' \| 'site', bridgeVersion: 2, theme, locale, path, visible, capabilities }` |
| host → app | `mp:theme` | `{ theme: { appearance, colors, radius?, fontFamily? } }`, colours as `rgb(r g b)` |
| host → app | `mp:locale` | `{ locale }` |
| host → app | `mp:visibility` | `{ visible: boolean }` |
| app → host | `mp:location` | `{ path }`, relative to the app (`mp:navigate` is the version 1 name) |
| host → app | `mp:go` | `{ path }` |
| app → host | `mp:title` | `{ title }` |
| app → host | `mp:open-tab` | `{ id, path }` |
| host → app | `mp:open-tab:result` | `{ id, result: 'opened' \| 'blocked' \| 'unsupported' }` |
| app → host | `mp:notifications` | `{ id, category }` |
| host → app | `mp:notifications:result` | `{ id, result: 'granted' \| 'denied' \| 'unsupported' \| 'needs_install' }` |
| host → app | `mp:viewport` | `{ height, keyboard: boolean }` |
| app → host | `mp:toast` | `{ level, message }` |
| app → host, host → app | `mp:confirm`, `mp:confirm:result` | `{ id, title, body, confirmLabel?, destructive? }`, `{ id, ok }` |
| app → host | `mp:open` | `{ target: { kind, id } }` |
| app → host | `mp:marco`, `mp:identity`, `mp:error` | `{ prompt }`, `{ signedIn }`, `{ message }` (dashboard only) |

A host that speaks version 1 answers the greeting with `mp:init` version 1
(the dashboard) or only with `mp:theme` and `mp:visibility` (the portal). The
SDK then keeps the version 1 behaviour: in such a portal only the title and
the location reach the host. Unknown types are ignored on both sides.

`marcapony-sdk/ui.css` is the style kit: plain CSS with the dashboard's theme
tokens as defaults and the classes `mp-page`, `mp-title`, `mp-section-title`,
`mp-muted`, `mp-btn` (with `--primary`, `--outline`, `--ghost`, `--destructive`),
`mp-input`, `mp-select`, `mp-textarea`, `mp-field`, `mp-label`, `mp-list`,
`mp-table`, `mp-notice` (with `--destructive`), `mp-empty`, `mp-dot` and
`mp-badge`. It works in any framework and sits in the `mp-kit` cascade layer, so
your own rules win.

```ts
import 'marcapony-sdk/ui.css'
```

```html
<main class="mp-page">
  <h1 class="mp-title">Orders</h1>
  <ul class="mp-list"><li>#1042 <span class="mp-list__meta">Today</span></li></ul>
</main>
```

Use only the theme tokens (`rgb(var(--primary))` and the others in the file) for
colours, so light and dark both work. The dashboard checks an app's styles when
it is deployed and refuses fixed colours, gradients, glass and blur.

## Sign-in inside the app

A portal app lives only inside the customer portal and is only ever opened by
someone who is already signed in. An app that should be open to everyone, with
sign-in when the visitor wants it (a game anyone can play, where an account
keeps the score), is a public app that uses portal accounts. Declare it in
`marcapony.json`:

```json
{
  "runtime": "2026-12",
  "placement": "public",
  "accounts": "customers",
  "dataAccess": "customer"
}
```

It stays on its own address, is never listed in or opened inside the portal,
and the account's portal customers can sign in to it.

A visitor who is not signed in then reaches the app directly and
`mp.identity(request)` answers null. Once they sign in, the same requests carry
the identity. The session is a cookie the platform owns: the app's code never
reads it, and the server keeps deciding with `identity()` and
`forRequest(request)`.

The browser helpers live in their own entry, with no key and nothing to
configure:

```ts
import { auth } from 'marcapony-sdk/browser'

const state = await auth.me() // { signedIn: false } or { signedIn: true, access, email, name, username }
```

There are two ways to sign a visitor in.

**The full sign-in page.** Send the visitor to it and they come back signed in,
to the path you name. It offers everything the business has switched on:
password, Google, registration.

```ts
location.assign(auth.signInUrl({ returnTo: '/play' }))
location.assign(auth.signInUrl({ provider: 'google' })) // straight to Google
```

The page can carry the app's look instead of the portal's: declare
`signInScreen` in `marcapony.json` (see the `marcapony` CLI's README).

**An e-mail code, on your own screen.** The app draws the form and never
handles a password:

```ts
const offer = await auth.options() // { emailCode, emailDelivery, signUp, google, signUpForm }
if (offer.emailCode) {
  await auth.sendCode(email, { locale: 'en' })
  if (offer.emailDelivery === 'link') {
    // No code to type: the visitor opens the link, here or in another tab.
    const state = await auth.waitForSignIn()
  } else {
    const { signedIn } = await auth.verifyCode(email, code)
  }
}
await auth.signOut()
```

- `sendCode` resolves the same way whether or not an e-mail went out, so it
  cannot be used to find out who has an account. Say "if the address can sign
  in, a code is on its way".
- `options().emailDelivery` says what the e-mail holds, as the business chose:
  `code` a six-digit code, `link` a sign-in link, `both` the two. With `link`,
  do not ask for a code: say the link is on its way and call
  `auth.waitForSignIn()`, which resolves once the visitor has opened it in this
  browser (`signal` stops it).
- The link opens a confirmation page on the app's address; after the visitor
  confirms they land back on the page `sendCode` was called from (its
  `returnTo`, the current page and hash by default) already signed in, so call
  `auth.me()` when the app starts.
- A code or link requested through the app works only on that app.
- `options().signUp` says what happens to an address without an account: `app`
  creates one when the code is correct, `hosted` means registration needs the
  full sign-in page (the business asks for more than an e-mail address), and
  `closed` means the business invites its customers itself. With `hosted`,
  `options().signUpUrl` may name a page on another domain where new visitors
  register (a site whose customer accounts live on a domain of their own);
  link new visitors there instead of the full sign-in page.
- `verifyCode` answers `{ signedIn: false }` for a wrong, used or expired code,
  and for anything that is not six digits.
  Any other failure throws `BrowserAuthError` with the HTTP `status`.
- `auth.me()` is for display. Never trust it for access: check on the server.
- `access` is false when the visitor is signed in but the business has not
  given them this app (no access rule admits them, or their e-mail is not
  verified). The app still opens for them, and the server sees no identity.
  `email` and `name` are absent then: the platform does not tell an app who a
  visitor is unless the business gave them the app. Say so instead of showing
  the signed-in state, and offer `auth.signOut()`.
- `auth.signOut()` resolves to `{ portalSignedOut }`. Under a site's
  `/_apps/<slug>` address, a visitor whose identity came from the site's
  customer account (they signed in there, not in the app) is signed out of
  that account too, and `portalSignedOut` is true: say "you are signed out of
  your account on this site". On the app's own hostname it is always false.
  When the platform cannot end that session from the app, the answer is
  `{ portalSignedOut: false, signedOut: false, reason: 'portal_session' }`:
  tell the visitor they are still signed in to their account on this site. If the site's customer account cannot be reached, `signOut()` throws
  `BrowserAuthError` with status 503; the app's own session is ended anyway,
  so offer to try again.

These routes are served by the platform under `/_marcapony/` on the app's
address, for an app that uses portal accounts on runtime `2026-12` or newer. From that runtime on
the app itself never receives a path under `/_marcapony/`.

The app is served on its own hostname and also under a site's `/_apps/<slug>`
address. The ready-made `auth` reads the page's address on each call and uses
`/_apps/<slug>` as its base there, so the same code works in both places;
`detectAppBase()` returns that base (`''` on the app's own hostname and on a
server). To pin it, pass `createBrowserAuth({ base: '/_apps/<slug>' })`, or
`base: ''` for the root; an explicit base always wins. `returnTo` is a path
inside the app, without the base. The e-mail code and sign-out under a site's
address need a platform release that serves them there; until then only the
full sign-in page works on that address.

Locally (`bun run dev`) there are no such routes and nobody is signed in; try
sign-in on the deployed app.

### Sign-up fields in the app

The business chooses what a sign-up asks for: only the e-mail address, a
username and the e-mail, or the full form with a name and a password, plus
any extra fields of its own. `options().signUpForm` describes it
(`{ profile: { name, username, password }, fields }`, null when registration
is not open); each field has a `key`, a `type`, `required`, a `label` in the
visitor's language, and `options` and `validation` where they apply.

When the sign-up has no password, a new visitor signs up with the e-mail code.
If the profile asks for more than the address, `verifyCode` answers
`needsProfile` with the fields to ask for. The address is proven by then, so
asking does not reveal whether it had an account. Ask for the fields and send
them within about ten minutes (`expiresAt`):

```ts
import { auth, signUpSheet } from 'marcapony-sdk/browser'

const result = await auth.verifyCode(email, code)
if (result.needsProfile) {
  const done = await signUpSheet({ fields: result.fields })
  // { signedIn: true }, or { signedIn: false, reason: 'cancelled' | 'expired' }
}
```

A visitor who opens the e-mail link instead of typing the code comes back to
the app with the sign-up still waiting: `auth.me()` answers
`{ signedIn: false, needsProfile: true }`. Open the sheet with
`(await auth.options()).signUpForm.fields` then.

`signUpSheet()` draws the fields in a dialog over the page (a bottom sheet on
narrow screens), with labels, keyboard focus kept inside, Esc to close and
errors read out with their field. It checks the values as the platform does,
asks whether a username is free while the visitor types, and calls
`auth.completeSignUp()`. Its own texts are in English or Turkish (`locale`,
or the page's `lang`), and `messages` replaces any of them. Match it to the
app with CSS variables: `--mp-sheet-bg`, `--mp-sheet-fg`,
`--mp-sheet-primary`, `--mp-sheet-primary-fg`, `--mp-sheet-error`,
`--mp-sheet-radius` and `--mp-sheet-font`. A page with a strict
`style-src` passes its `nonce`.

To draw the form yourself, use the same pieces:

- `auth.completeSignUp(fields)` creates the account and signs the visitor
  in. It throws `SignUpError` with `code` `invalid_field` (and `field`,
  `reason`), `username_taken`, or `pending_expired` (send a new code).
- `auth.usernameAvailable(name)` answers `{ available, reason? }`; a name that
  breaks the rule is answered without a request.
- `validateUsername(name)` and `checkSignUpField(field, value)` apply the
  rules locally: a username has 3 to 24 letters, digits, `_`, `.` or `-`, does
  not start or end with `.` or `-`, and is not a reserved name. Case does not
  make two names different.
- `auth.changeUsername(name)` changes the signed-in visitor's username.

These need a platform release that is not live yet.

## Your app's own records

An app with `"dataAccess": "customer"` (a portal app, or a public app with
`"accounts": "customers"`) can keep JSON records for the signed-in customer:
preferences, a log, a wish list. Declare a collection under `collections` in
`marcapony.json` together with a permission that grants `records.own.read`
and `records.own.write` (see the `marcapony` CLI's README), deploy, and have
the owner give that permission to customers on the app's page. Then:

```ts
interface Entry extends Record<string, unknown> {
  status: 'open' | 'done'
  loggedAt: string
}

const entries = mp.forRequest(request).me.records<Entry>('entries')

await entries.put('2026-11-14', { status: 'done', loggedAt: '2026-11-14' })
const one = await entries.get('2026-11-14') // null when there is none
const page = await entries.list({ index: 'loggedAt', gte: '2026-11-01', order: 'desc' })
if (one) await entries.put(one.key, { ...one.data, status: 'open' }, { ifVersion: one.version })
await entries.delete('2026-11-14')
const created = await entries.create({ status: 'open', loggedAt: '2026-11-15' })
```

- Reads need the `records.own.read` grant and writes `records.own.write`. A
  customer without the permission gets `PermissionDeniedError` (403).
- A record belongs to the customer who wrote it. The platform takes the
  customer from the identity, so two customers can use the same key and
  neither can reach the other's record.
- `put` replaces the whole record. Pass `ifVersion` to write only if nobody
  changed it since you read it; a mismatch throws `ConflictError`.
- `list` returns `{ data, meta: { nextCursor } }`; pass `nextCursor` back as
  `cursor` until it is null. Without `index` the most recently changed records
  come first. With `index` (a field declared under `indexes`) it takes one
  filter: `eq`, `prefix` (string indexes), or `gte` / `lte` (number and date
  indexes, inclusive). Filter further in your own code.
- A record is at most 64 KB, a key 1 to 128 of `A-Z a-z 0-9 . : _ -` (never a
  lone dot or two dots in a row). One customer holds at most `maxRows` records
  per collection: a write past it throws `CollectionFullError`. The account's
  plan caps the total (`TierLimitError`).
- These writes are real in test mode, and each environment has its own
  records. While the owner previews the app as a customer nothing is saved and
  the answer carries `simulated: true`.
- Do not store card data or passwords, and do not copy what the platform
  already holds.

## Product requests and quotes

An app with `"dataAccess": "customer"` can let the signed-in customer ask for
products and follow the quotes the business sends back. The request reaches the
business's team as a deal, and the team prices it.

```ts
const me = mp.forRequest(request).me

const sent = await me.deals.create(
  {
    items: [{ productId, variantId, quantity: 40, note: 'Matte finish' }],
    note: 'Delivery to our Izmir branch, please.',
    expectedDate: '2027-02-15',
  },
  { idempotencyKey: `request-${cartId}` },
)

const requests = await me.deals.list({ page: 1, perPage: 20 })
const one = await me.deals.get(sent.id) // one.stageLabel, one.items, one.quotes

const quotes = await me.quotes.list() // open ones first; { status: 'accepted' } narrows it
const quote = await me.quotes.get(quoteId) // lines and totals
```

Declare the scopes, and a permission the owner gives to customers on the app's
page, in `marcapony.json`:

```json
"apiScopes": [
  { "scope": "deals:write", "reason": "Sends the customer's request to your team" },
  "deals:read",
  "quotes:read"
],
"permissions": [
  { "id": "quotes", "label": "Ask for a quote",
    "grants": ["deals.own.create", "deals.own.read", "quotes.own.read"] }
]
```

| Call                              | Scope         | Grant              |
| --------------------------------- | ------------- | ------------------ |
| `me.deals.create`                 | `deals:write` | `deals.own.create` |
| `me.deals.list`, `me.deals.get`   | `deals:read`  | `deals.own.read`   |
| `me.quotes.list`, `me.quotes.get` | `quotes:read` | `quotes.own.read`  |

The owner approves `deals:write` on the app's page; the two read scopes are
granted at deploy, because they reach only the signed-in customer's own data.

**Requests**

- A request never carries a price. It names products, quantities and notes; any
  other field (a price, a title, a customer) throws `ValidationError`. Do not
  show the customer a total as if it were agreed: the quote holds the price.
- Products must be published, and a variant must belong to its product.
  `ValidationError.fields` names the line, such as `items.0.productId`.
- Each call opens a new request. Use one `idempotencyKey` per request the
  customer sends, and a new one when they change it: the same key never opens a
  second request. It throws `ConflictError` when the request it opened is no
  longer there.
- A customer can send 10 requests an hour, counted across the business's apps.
  Past that `create` throws `RateLimitError` with `retryAfter` null: ask the
  customer to try again later.
- `list` holds the requests this app sent, and others whose stage the business
  shows to customers. `items` and `note` are filled only for a request this
  customer sent through an app. `stageLabel` is null when the business shows no
  name for the stage.
- `quotes` on a request lists the ids and statuses of its quotes, or is null
  when the app or the customer may not read quotes.
- In test mode the input is checked as for real and nothing is saved. The answer
  has every field, a `test_` id and `simulated: true`; reading that id answers
  404. Reads are real.

**Quotes**

- The customer reviews, accepts and pays a quote in the customer portal, signed
  in. `portalPath` (`/quotes/<id>`) is the quote's path there: put the address
  of the business's portal in front of it. The SDK does not know that address,
  so keep it in a setting of your app. From an app shown inside the portal, open
  it on a click with `host.openExternal(url)`.
- The SDK has no public address of a quote and no call that accepts, declines or
  pays one.
- `status` is one of:

  | `status`         | Meaning                                                       |
  | ---------------- | ------------------------------------------------------------- |
  | `sent`, `viewed` | Open, waiting for the customer's answer                       |
  | `accepted`       | The customer accepted it                                      |
  | `converted`      | Accepted, and the business turned it into an order            |
  | `declined`       | The customer declined it                                      |
  | `expired`        | `validUntil` passed before it was accepted                    |
  | `superseded`     | The business is replacing it, or replaced it, with a revision |
  | `cancelled`      | The business withdrew it                                      |

- Reading a quote through the SDK does not mark it `viewed`.
- `payment` is `waiting` while the customer can pay in the portal, `paid`,
  `refunded`, or `none` when there is nothing to pay at the moment.
- `list` puts the quotes that wait for an answer or a payment first, the one
  that runs out soonest on top. Keep that order: the list is paginated.
- Once a quote is `expired`, `declined`, `cancelled` or `superseded`, `get`
  answers `items: []`; its number, dates and totals stay.
- A `superseded` quote stays in the list until the new revision is sent.
  `revisionPending` is true while the business prepares it, and `replacedById`
  on `get` names the revision that took its place.
- `taxAmount` is 0 when the business does not show tax on its quotes. Show
  `total` as it is instead of adding up the parts.

## Marketplace sellers

On a package with the portal marketplace, the owner can let some customers
sell their own products through a portal app. The app declares a permission
whose grants are `products.own.read` and `products.own.write`; the owner gives
it to a portal role (a seller role they assign; a role customers pick at sign-up
is refused) on the app's page in the dashboard.

```ts
const me = mp.forRequest(request).me
const image = await me.media.upload(file, { fileName: file.name }) // a File or Blob carries its type
const draft = await me.products.create({ name: 'Kupa', price: 120, imageIds: [image.id] })
await me.products.submit(draft.id)
```

- Products start as drafts in the account's default language. `submit` sends
  one to the owner's team, which approves it before it goes live; when the
  owner turned review off, `submit` publishes at once. Show the seller
  `reviewStatus` (`pending`, `approved`, `rejected`) and `reviewNote`.
  Editing a draft that waits for the team withdraws it (`reviewStatus`
  becomes null), so the team never approves a version it did not see;
  `submit` again when the edit is done.
- An `update` of a live product under review applies `stock` and `trackStock`
  at once and holds the other fields in `pendingChanges`; the live version
  keeps selling until the team approves. `setVariants` on such a product
  answers `{ heldForReview: true }`. `unpublish` takes a product off the site
  and makes a waiting edit part of the draft.
- A seller sets only the fields of `SellerProductInput`: status, slug, tags and
  language are refused. Description and detail HTML is cleaned to a safe set
  of tags. `imageIds` takes only images the seller uploaded, and a tenant that
  limits sellers to some categories needs one of them as `categoryId`.
- `media.upload(bytes, { contentType })` sends the raw image (jpeg, png, webp,
  gif or avif, at most 10 MB). Pass an `idempotencyKey` to make it safe to
  retry; without one it is sent exactly once. A seller may keep 50 uploaded
  images that no product uses yet.
- A seller deletes only a product that is not live. Another seller's product,
  or one of the team's, answers 404. Writes count toward the owner's
  per-seller and account product limits (`TierLimitError`).
- In test mode the product writes are simulated: they answer with a simulated
  record whose id does not exist, so a later call on it (such as `submit`
  after `create`) answers 404. Image uploads are real in test mode. Try the
  whole flow on a live environment.

## Shared records

A collection declared with `"scope": "shared"` (see the `marcapony` CLI's
README) holds records that belong to the app, not to one customer. Read and
write it with the same calls as `me.records`:

```ts
const rates = mp.records<{ code: string; rate: number }>('rates')
const page = await rates.list({ index: 'code', eq: 'USD' })

// As the signed-in person: a `signed_in` collection, or a team member's write.
await mp.forRequest(request).records('menu').put('monday', { dish: 'Mercimek' })
```

- A `public` collection is readable without a signed-in person and without a
  grant. A `signed_in` one needs `forRequest(request)` and its read grant.
- A writer the collection does not list throws `PermissionDeniedError` with
  code `write_not_allowed`. `maxRows` caps the whole collection
  (`CollectionFullError`).
- Public reads can be up to a minute old.
- On a collection an automation feed writes (`"feed"` in `write`), the page
  `meta` from `list()` also carries `lastFedAt` (ISO time of the last
  successful refresh, or null) and `lastFeedStatus` (`ok`, or the reason the
  last run failed). Use `lastFedAt` for a "last updated" line. Customer
  collections never carry these fields.
- Never put personal data in a shared collection: every reader of the app sees
  it.

## Staff and the customer pass

A business can mark a portal role as a **staff role** in the dashboard. A
portal user holding it signs in to the portal as usual and acts for the
business in your portal app: a cashier screen, a check-in screen. Declare the
staff screens' permissions with a `level` in `marcapony.json`:

```json
"permissions": [
  { "id": "card", "label": "My card", "grants": ["customer-pass.own.issue"] },
  { "id": "cashier", "label": "Cashier", "level": "staff",
    "grants": ["customers.staff.identify", "records.shared.staff.write"] },
  { "id": "rewards.edit", "label": "Change rewards", "level": "manager" }
]
```

- `staff` permissions go to every staff role of the business without a rule;
  `manager` ones are given one by one by the owner. Customers never get a
  staff permission, and the staff grants (`customers.staff.identify`,
  `records.shared.staff.read`, `records.shared.staff.write`) only work for a
  staff role.
- `who.staffRole` (from `identity()`) is set when the person acts under a
  staff role, for display. The platform checks the role on every call.
- A staff member writes a shared collection whose `write` lists `team` with
  `forRequest(request).records(name)`; the platform records who wrote it.

The customer's phone shows a QR code that names them for 60 seconds, and the
cashier's screen reads it:

```ts
// The customer's screen: refresh after refreshAfter while it is open.
const pass = await mp.forRequest(request).me.customerPass.issue()
// pass.token goes into the QR code; it is opaque and names no one to a camera.

// The cashier's screen, after scanning:
const at = await mp.forRequest(request).staff.customerPass.verify(scanned)
// at.customerId, at.name, at.passId
```

- `verify` throws `ValidationError` with code `invalid_pass` for a forged pass,
  one of another business or of a customer that is gone, and `pass_expired` for
  an old one (ask the customer to show it again). Both calls throw
  `ServerError` with code `pass_unavailable` while the platform cannot issue
  passes.
- Keep `passId` with a reward redemption, so one pass redeems once.
- Record a visit by emitting your declared event from the app's server with
  the customer id and the staff member (`who.sub`) as its `recordedBy`.
- Both calls are real in test mode: they change nothing.
- They need a platform release that is not live yet.

### Keeping a customer's records at the till

A loyalty card belongs to the customer, but the cashier writes it. Declare it
as a customer collection, give customers a permission with
`records.own.read` only (so they see the card and cannot change it), and give
staff one with `records.customer.staff.read` and
`records.customer.staff.write`:

```ts
const at = await mp.forRequest(request).staff.customerPass.verify(scanned)
const card = mp.forRequest(request).staff.customerRecords(at.customerId)('cards')
const ledger = mp.forRequest(request).staff.customerRecords(at.customerId)('ledger')

// One entry per pass: a second scan of the same QR throws ConflictError.
await ledger.put(`stamp-${at.passId}`, { at: new Date().toISOString() }, { createOnly: true })
const current = await card.get('card')
await card.put(
  'card',
  { stamps: (current?.data.stamps ?? 0) + 1 },
  current ? { ifVersion: current.version } : { createOnly: true },
)
```

- The records are the customer's own: they read them with
  `me.records(name)` and they go with the customer's erasure. The platform
  records the staff member as the writer of every write.
- `createOnly` writes only when the key is free and `ifVersion` only over that
  version; both throw `ConflictError` otherwise. Read again and retry on a
  version conflict, so two tills never lose a stamp.
- Take the customer id from a verified pass, never from the browser. A
  customer who is not the business's, or was erased, throws `NotFoundError`
  with code `customer_not_found` on every call, `get` included; only a missing
  record is null.
- Real in test mode, like `me.records`; simulated while the owner previews.

A manager can find a customer who has no QR with them:

```ts
const found = await mp.forRequest(request).staff.customers.search('Ayşe')
// [{ id, name, phoneHint: '4567', emailHint: 'a***@example.com' }]
```

It needs a permission that grants `customers.staff.search`, which counts as a
manager permission unless it says `level: "staff"`. It answers hints only,
never a whole phone number or address, and at most 10 matches.

These calls need a platform release that is not live yet.

## Data access

Every app declares whose data it works with (`dataAccess` in `marcapony.json`,
set in the dashboard):

| `dataAccess` | Placement | Plain client (no identity)                                      |
| ------------ | --------- | --------------------------------------------------------------- |
| `account`    | site      | every route its scopes allow (integrations, back-office tools)  |
| `visitor`    | site      | catalog reads, bookings and form entries for anonymous visitors |
| `customer`   | portal, or site with `accounts: customers` | the same as `visitor`; `me.*` through `forRequest()` |
| `team`       | portal    | the same as `visitor`; account groups through `forRequest()`    |

A deploy can only narrow it; widening is done in the dashboard.

## The site's look

`mp.site.theme()` (scope `site:read`) answers the website's active theme, so
an app shown on the site can look like it:

```ts
const theme = await mp.site.theme()
// { light: { primary: 'rgb(37 99 235)', … }, dark: null, defaultAppearance: 'light',
//   radius: '0.5rem', fonts: { heading: 'Playfair Display', body: 'Inter' },
//   fontStylesheetUrl: 'https://fonts.googleapis.com/css2?…' }
```

- Colours are CSS `rgb(R G B)` strings with the names the customer portal
  sends a framed app as `mp:theme` (`primaryForeground` goes on
  `--primary-foreground`). A colour the theme stores in a form that does not
  parse is left out, so keep a default for every key.
- `dark` is null when the theme has no dark palette; `defaultAppearance` says
  whether the palette reads as light or dark.
- Load `fontStylesheetUrl` (when not null) with a `<link rel="stylesheet">`
  before using `fonts`.
- An account without a theme answers the platform default theme.
- Call it on your server and hand the result to your interface. Inside the
  portal, the `mp:theme` message takes priority: it follows the visitor's
  light or dark choice.

## Open booking times

`mp.availability.list()` (scope `availability:read`) answers which booking
times are open, day by day, so a visitor can pick one:

```ts
const grid = await mp.availability.list({ from: '2026-12-07', to: '2026-12-13' })
// { timezone: 'Europe/Istanbul', today: '2026-12-07', slotDuration: 30, isFullDay: false,
//   bookableResourceId: null,
//   weeklyHours: { mon: [{ open: '10:00', close: '18:00' }], …, sat: [{ open: '10:00', close: '14:00' }], sun: null },
//   days: [{ date: '2026-12-07', isOpen: true, slots: [{ time: '10:00', available: true }, …] }, …] }
```

- `weeklyHours` is the weekly opening schedule the grid is built from, per
  weekday (`mon` … `sun`): `null` when closed, or the opening ranges as
  `{ open: 'HH:MM', close: 'HH:MM' }` in `timezone` (two ranges on a day with
  a break). Show it instead of hard-coding opening hours. It holds opening
  hours only, never bookings, blocked times or holidays.

- It never returns a booking, a customer or the reason a time is taken: a
  booked, a blocked and an already past slot are all `available: false`. A
  visitor-facing booking app needs only `availability:read` and
  `reservations:write`; do not give it `reservations:read`.
- At most 31 days per call. A day with nothing bookable (closed, before
  `today`, or every time taken) comes back with `isOpen: false` and no slots,
  so do not tell visitors the business is closed on such a day: say there is
  no open time.
- Call it on the base client (`mp.availability`), never through
  `mp.forRequest(request)`: a signed-in identity is refused with 403.
- Book a time with `mp.reservations.create` and an `idempotencyKey`. A time
  taken in between answers 409: read the day again and let the visitor choose.
- `bookableResourceId` only reads one person's grid. Booking that person is
  not available to apps yet (`reservations.create` takes no resource), so a
  per-person booking flow cannot be finished from an app today.

## Booking invites

The business picks a customer and describes a meeting in its dashboard, and
gets a link to your app that ends in `#invite=<token>`. The token is in the URL
fragment, which a browser never sends to a server, so it stays out of access
logs: read it in the page and send it to your own server in a header or a
request body, never in a URL. Your page shows that
customer the meeting and lets them pick only the time.
`mp.reservationInvites` (scope `reservation-invites:use`) does both steps:

```ts
// In the page:
//   const token = new URLSearchParams(location.hash.slice(1)).get('invite')
//   fetch('api/invite', { headers: { 'x-invite-token': token } })
// On your server:
const token = request.headers.get('x-invite-token')
if (!token) return notFound()

const invite = await mp.reservationInvites.get(token, { from: '2026-12-07', to: '2026-12-13' })
// { status: 'pending', greetingName: 'Ada', businessName: 'Acme', topic: 'Yearly review',
//   durationMinutes: 30, locale: null, window: { from: '2026-12-07', to: '2026-12-20' },
//   booking: null,
//   availability: { timezone: 'Europe/Istanbul', today: '2026-12-07', slotDuration: 30, …, days: […] },
//   verification: { required: false, sentTo: null } }

const booked = await mp.reservationInvites.book(
  token,
  { date: '2026-12-08', time: '10:00' },
  { idempotencyKey },
)
// booked.booking → { date: '2026-12-08', time: '10:00', canChange: true }
```

- The token is the only credential of the page, so treat it like a password:
  call these methods on your server, never log the token or put it in an
  analytics event, and take it out of the address bar once the page has
  loaded (`history.replaceState`). Keep it on your server first, for example
  in a short-lived `HttpOnly` cookie, so a reload still finds the invite. The
  SDK sends it in a header, not in the URL.
- The answer holds only what the customer needs: a first name to greet, the
  business name, the topic, the length, the picked time and the open times.
  It carries no e-mail, phone or id, and nothing about other bookings.
- `availability` has the shape `availability.list()` answers, cut to the
  invite's `window` and at most 31 days per call; pass `from` and `to` to
  page through a longer window. It is `null` when no time can be picked.
- `book` confirms the booking at once. Calling it again moves the booking
  while `booking.canChange` is true; after that it throws `ConflictError`
  with code `change_window_closed`. A time taken in between throws
  `ConflictError` with code `slot_taken`: read the invite again and let the
  customer choose another.
- `status: 'cancelled'` means a time was picked and the business cancelled
  that booking later. A token that is unknown, malformed, replaced by a newer
  link or withdrawn throws `NotFoundError`, a malformed one without a request. An invite that ran out before a time was
  picked throws `InviteExpiredError`: ask the customer to request a new link.
- In test mode `book` books nothing and answers with `simulated: true`.
- It exists on the base client only (`mp.reservationInvites`): the invite,
  not a signed-in person, decides what the page may see.

### E-mail code before booking

A business can ask that whoever opens an invite link proves it reaches the
customer's e-mail before a time is booked or moved. The invite then answers
`verification: { required: true, sentTo: 'a•••@a•••.com' }`, and every `book`
call needs the proof of a code the customer typed:

```ts
if (invite.verification?.required) {
  // The customer presses "Send code": a 6-digit code goes to their address.
  const sent = await mp.reservationInvites.requestCode(token)
  // { sentTo: 'a•••@a•••.com', expiresInSeconds: 600, resendAfterSeconds: 60 }

  // The customer types it in:
  const { proof } = await mp.reservationInvites.checkCode(token, code)
  // Keep the proof on your server with the token; it is valid for 30 minutes.

  await mp.reservationInvites.book(token, { date, time }, { idempotencyKey, proof })
}
```

- Show `sentTo` so the customer knows where to look. It is masked; the SDK
  never sees the address itself, and the code always goes to the address the
  business has on record, never one typed on your page.
- One code a minute and five an hour per invite; asking sooner throws
  `RateLimitError` with `retryAfter`. Use `resendAfterSeconds` for the
  resend timer. `requestCode` is sent once and never retried.
- A code is valid for 10 minutes and five tries. A wrong code throws
  `InviteCodeInvalidError` with `attemptsRemaining`; a code that ran out or
  was tried too often throws `InviteCodeExpiredError`: ask for a new one.
- A proof books and moves this invite through this link for 30 minutes. A
  booking without a valid one throws `VerificationRequiredError` (status
  403): ask for a new code. The proof is a credential like the token: keep it
  on your server, for example next to the token in the `HttpOnly` cookie, and
  never log it.
- `ConflictError` with code `verification_unavailable` means no code can reach
  this customer: tell them to contact the business, which has to fix the
  address. `verification_not_required` means the business does not ask for a
  code (book without one).
- In test mode the code goes to the app's test recipients, the team members
  the owner picks in the app's test mode settings, instead of the customer,
  and a proof got in test mode only books simulated. Without a test recipient
  `requestCode` throws `ConflictError` with code `test_recipients_missing`.

## The business record

`mp.business.get()` (scope `business:read`) answers what the business is and
how it operates, so an app can write in its voice and show its details:

```ts
const business = await mp.business.get({ locale: 'en' })
// { name, title, summary, intro, notes, tone, timezone, siteUrl, logoUrl,
//   contact: { phone, email, address } | null, social: [{ label, url }],
//   faqs: [{ id, question, answer, order, source }], … }
```

- Every text field is resolved for one locale: the requested `locale`, else the
  account's default, never a merge. A `locale` the site does not serve is
  rejected with a 400 `validation_failed` error.
- A field the owner never wrote is `null`, and an empty section is `[]` or
  `null`. Nothing is padded with a placeholder, so show "not provided" instead
  of a blank line.
- `timezone` is the IANA zone the business runs on; read opening hours and
  booking times in it.
- The business authorized your key, so the answer is not limited to what the
  site shows to search engines and assistants.

## Managing products

An `account` app with the `products:write` scope manages the catalog. So
does a team app, through `mp.forRequest(request)`, for a member given a
permission with the `products.write` grant (and `products.read` to list); the
member acts with their own role.

```ts
const draft = await mp.products.create({ name: 'Mug', price: 120, currency: 'TRY' })
await mp.products.update(draft.id, { stock: 12, trackStock: true })
await mp.products.publish(draft.id)
```

- `create` makes a draft in the account's default language. Publishing is its
  own call, `publish` / `unpublish`; `status` in a payload is a 400.
- `update` changes only the fields you send. Send `[]` to clear a list such as
  `tags`.
- Such an app also reads drafts and archived products, filters `list` by
  `status`, `createdVia` and `createdByCustomerId`, and sees where each product
  came from. Every other app sees published products only.
- Variants (with the variants plugin): read the axes with
  `mp.variantTypes.list()`, then set the whole list of combinations with
  `mp.products.setVariants(id, { combinations })`. A combination you leave
  out is removed, so start from `mp.products.variants(id)`.
- A write runs with the role and category limit of the member on a team app,
  else of the person who created the app's key, and creates count toward the
  account's product limit.

## Characters

An app or a game can talk to the account's characters from its server. The
owner creates a character in the dashboard, switches it on for apps, gives it a
daily budget and grants it to the app; granting adds the `personas:chat` scope
to the app's environments. Only granted characters exist for the app: any other
slug answers `NotFoundError`.

```ts
const mp = createClient({ apiKey: env.MARCAPONY_API_KEY, baseUrl: env.MARCAPONY_API_URL })

const chat = await mp.personas.start('barista', { endUser: player.id, locale: 'en' })
for await (const event of chat.stream('What do you recommend today?')) {
  if (event.type === 'text') show(event.content)
}
const reply = await chat.send('And a dessert?') // waits for the whole answer
```

| Call                                     | What it does                                                    |
| ---------------------------------------- | --------------------------------------------------------------- |
| `personas.list()`, `personas.get(slug)`  | The granted characters: name, description, avatar, greeting, starter questions, `available` |
| `personas.start(slug, options)`          | Starts a conversation and returns a chat                        |
| `personas.resume(slug, id, { history, endUser })` | A chat for a conversation you stored; makes no request          |
| `chat.send(text)`                        | Sends a message and resolves to `{ messageId, text, turn, testMode }` |
| `chat.stream(text)`                      | The same message, as events while the answer is written         |
| `chat.report(messageId, reason)`         | Reports an answer as `'unsafe'`, `'wrong'` or `'other'`         |
| `chat.verify()`                          | Records that you checked the visitor (see Turnstile below)      |
| `chat.transcript()`                      | The stored messages, when the character keeps transcripts       |

- `personas` is only on the client from `createClient`, never on
  `forRequest()`: these calls do not act as a signed-in person. To use a
  signed-in person's id as the end user, pass it as `endUser`.
- `endUser` is your own opaque id for the player or visitor (not an e-mail
  address). Marcapony stores only a keyed hash of it and uses it for the
  per-player limits. Pass `endUserIp` too, so the limit on new players per
  address applies.
- A conversation started with `endUser` belongs to that player: every later
  call must name the same id, or it answers `NotFoundError`. The chat sends it
  for you (`chat.endUser`); pass it to `resume` as `{ endUser }` as well.
- A stream yields `message_start` (the id of the answer), `text`, `tool_call`
  and `tool_result` (the character looked something up), `retract` and `done`.
  `retract` withdraws the message with that id: remove what you showed of it.
  A new `message_start` follows with the replacement.
- A turn that fails ends with an `error` event and no `done`: the iterator
  throws, and nothing of the turn is kept in the history. Remove the text you
  showed of it. `send` never resolves to a partial answer; it throws
  `PersonaUnavailableError`, `ServerError` (`service_unavailable` or
  `server_error`) instead.
- A message is never retried, so a dropped connection can never be charged
  twice; send it again yourself if you want to. The one exception is a refused
  history (see History), which the API refuses before the turn runs. A message may take up to 120
  seconds, whatever `timeoutMs` is set to. Send one message of a chat at a time.

### Showing answers

An answer (`reply.text`, the `text` events of a stream, and the answers in
`chat.transcript()`) is Markdown. Characters write only a small subset: bold,
emphasis, strikethrough, inline code, links, bare URLs and one level of `-` or
`1.` lists. Shown as it is, a visitor sees `**Burger**` and
`[Burger](https://...)`, so render it:

```ts
import { personaMarkdownToText, renderPersonaMarkdown } from 'marcapony-sdk'

bubble.innerHTML = renderPersonaMarkdown(reply.text)
notify(personaMarkdownToText(reply.text)) // "Try the Burger (https://...)"
```

`renderPersonaMarkdown` escapes all text and turns only that subset into
HTML, so its output is safe to set as `innerHTML`. Headings, images, tables,
quotes and raw HTML stay as escaped text. A link opens in a new tab with
`rel="noopener noreferrer"`, and only http, https, mailto and tel links and
relative URLs become links; any other scheme, such as `javascript:`, shows just
the label. While a stream is running, render the whole text received so far
each time, not each piece. `personaMarkdownToText` strips the markup for
notifications, SMS or any place without HTML. In a browser bundle you can
import both from `marcapony-sdk/markdown`, which pulls in nothing else.

A React app may use `react-markdown` instead; keep raw HTML off (do not add
`rehype-raw`) and keep its default URL check.

### History

Unless the character keeps transcripts (`chat.storesTranscripts`), Marcapony
remembers nothing between messages: each message carries the conversation so
far. The API signs every answer and every accepted visitor message, and refuses
a history with a missing or changed signature (`ValidationError`,
`invalid_history`), so nobody can put words in the character's mouth. The chat
keeps the signed entries in `chat.history` and sends them for you: at most 30,
the oldest dropped first. A visitor message may be up to 2,000 characters
(`PERSONA_HISTORY_MAX_USER_CHARS`); an answer comes back as long as the
character wrote it, up to 32,768 characters
(`PERSONA_HISTORY_MAX_ANSWER_CHARS`), and is accepted back in full. Once a conversation has answered, every message
must carry at least one signed answer. When the history is refused anyway, a
chat from `start` begins a new conversation with the same options and sends the
message there (`chat.id` changes, so store it again); a chat from `resume`
throws `ValidationError` with `invalid_history`, and you start a new one.
Store the entries with the conversation id if you need to `resume` later.

### Errors

| Error                        | Codes                                                         |
| ---------------------------- | ------------------------------------------------------------- |
| `PersonaUnavailableError`    | `persona_unavailable`, `feature_paused`: switched off or paused for now |
| `PersonaLimitError`          | a budget or limit was reached: `persona_daily_cap`, `persona_monthly_cap`, `app_daily_cap`, `account_daily_credit_cap`, `daily_limit_reached`, `monthly_limit_reached`, `conversation_limit_reached`, `test_mode_daily_cap`, `beta_budget_reached` |
| `VerificationRequiredError`  | `verification_required`                                       |
| `RateLimitError`             | `rate_limited`: too many messages from one player, or too many new players from one address |

A game can show "the shopkeeper is resting" for the first two instead of
failing. No request is ever retried on them. An `error` event in a stream is
thrown by the iterator as the same classes.

A `RateLimitError` carries `retryAfter`, the seconds to wait. A start with an
`idempotencyKey` waits that long and tries again by itself when it is 60
seconds or less; a message is never sent again, so wait and send it yourself.
`personasHandler` passes the wait on to the browser as a `Retry-After` header.

### Test mode

While the app is in test mode, characters answer on a cheaper model, nothing is
charged, and each app has 50 test messages a day (`test_mode_daily_cap`).
Answers carry `testMode: true`.

### `personasHandler`

The browser must never hold the app key, so the chat screen calls the app's
own route, and `personasHandler` forwards it:

```ts
import { Hono } from 'hono'
import { createClient, personasHandler } from 'marcapony-sdk'

const app = new Hono<{ Bindings: Env }>()
app.all('/api/chat/*', (c) => {
  const mp = createClient({ apiKey: c.env.MARCAPONY_API_KEY, baseUrl: c.env.MARCAPONY_API_URL })
  return personasHandler(mp, { secret: c.env.MARCAPONY_APP_SECRET })(c.req.raw)
})
```

| Route below `basePath` (default `/api/chat`)  | Body                                   |
| ---------------------------------------------- | -------------------------------------- |
| `GET /:slug`                                   | The character's summary                |
| `POST /:slug/conversations`                    | `{ locale? }` → `{ conversationId, storesTranscripts, testMode }` |
| `POST /:slug/conversations/:id/messages`       | `{ text, history?, turnstileToken? }` → the reply and `history`; streams when the request accepts `text/event-stream`, with `history` on the `done` event |
| `POST /:slug/conversations/:id/reports`        | `{ messageId, reason, note? }`         |
| `POST /:slug/conversations/:id/verify`         | `{ token }`, with Turnstile only       |

Errors come back as `{ code, error }` with the API's status.

- **The visitor cookie.** The handler gives every visitor an anonymous id in
  the `mp_eu` cookie (HttpOnly, Secure, SameSite=Lax, Path `/`, one year),
  signed with `MARCAPONY_APP_SECRET`, and sends it as `endUser`. A missing or
  forged cookie gets a new id. Marcapony sets `MARCAPONY_APP_SECRET` for every
  environment of an app that a character is granted to; it stays the same
  across deploys, and rotating it in the dashboard gives every visitor a new
  id. Locally there is none: pass a fixed development value of at least 32
  characters. An app with its own sign-in can pass
  `endUser: (request) => id` instead (return null to fall back to the cookie).
- **Visitor IP.** The handler passes the visitor's address as `endUserIp`
  (and to the Turnstile check), read from `cf-connecting-ip` by default. Only
  Cloudflare sets that header in a way a browser cannot forge: on any other
  host, or behind another proxy, pass `clientIp: (request) => ...` reading a
  source you trust, or the limit on new visitors per address can be bypassed.
- **History.** The handler stores nothing. It forwards the history the browser
  sends, unchanged, and returns the signed list to keep for the next message
  (for example in `sessionStorage`).
- **Allow-list.** `personas: ['barista']` limits which slugs the browser may
  address; by default every granted character.
- **Turnstile.** For a public game, pass `turnstile: { siteKey, secretKey }`
  from your own Turnstile widget. Conversations then need a check before the
  first message and after every 10 messages: the handler answers 401
  `{ code: 'verification_required', turnstileSiteKey }`, the browser shows the
  widget and sends the message again with `turnstileToken`, and the handler
  checks the token with Cloudflare, calls `chat.verify()` and sends the
  message once more.

### Your players' data

You are the data controller for your players: the end-user ids you pass or the
handler's cookie creates, and everything players type. Say so in your privacy
notice, and do not put personal data in `endUser` or `metadata`.

## Notifications

An app that works with its customers (`"dataAccess": "customer"`) can notify
one of them: a row in the customer's portal inbox, and a push to the devices
where they turned notifications on for the app and the category.

```ts
const sent = await mp.notifications.send({
  customer: customerId, // customers.id, as in customer events
  category: 'reward',
  title: 'Your reward is ready',
  body: 'Your next coffee is on us.',
  path: '/rewards',
  idempotencyKey: `reward-${stampCardId}`,
})
// { id, status: 'queued' } or, in test mode, { id, status: 'simulated' }
```

- Declare the categories under `notifications` in `marcapony.json` and the
  `notifications:send` scope in `apiScopes`; the owner approves the scope on
  the app's page. Only transactional notifications about the customer's own
  dealings with the business (a reward, a booking, an order).
- `title` has at most 60 characters, `body` at most 160, `path` is a path of
  the app (the path rule of `marcapony-sdk/host-protocol`), `tag` (at most 32
  of `A-Z a-z 0-9 _ -`) lets a newer notification replace an undelivered one,
  and `idempotencyKey` (at most 100 characters) makes a retried call send
  once. The key travels in the body only, so a refused send (the scope still
  waiting for the owner, no portal account yet, the day's quota) can be tried
  again with the same key once the cause is gone: the platform answers it
  afresh. An input that cannot be valid throws a `TypeError` before any
  request. Keep personal data out of the text: it shows on a lock screen.
- Errors: `ValidationError` (400 `invalid_*`), `InsufficientScopeError` (403
  `scope_missing`; `ScopePendingError` while the owner has not approved it),
  `NotificationCategoryError` (403 `category_unknown`), `NotFoundError` (404
  `customer_not_found`), `NoPortalUserError` (409 `no_portal_user`: the
  customer has no portal account) and `RateLimitError` (429
  `quota_exceeded`, never retried). The platform allows 1,000 sends a day per
  app, 5 per customer per app and 20 per customer across apps.
- Test traffic reaches nobody: the send is checked and logged and answers
  `status: 'simulated'`.
- Server only, like `events`: it is on the client from `createClient`, never
  on `forRequest()`.
- Needs a platform release that is not live yet.

## Events and actions

An app can tell the business that something happened, and can be asked to do
something. Both are declared in `marcapony.json` (see the CLI's README) and
need a platform release that is not live yet.

### Events

```ts
const emitted = await mp.events.emit('prize_won', { prize: '10% off', couponCode: 'X7K2' })
if (emitted.ignored === 'test') {
  // A test environment, or the app is in test mode: checked, not stored.
}
```

- The name is one of the app's declared `events`, and `data` holds only the
  fields that event declares, with their types. Anything else is a
  `ValidationError` that names the field. `data` is at most 4 KB.
- The owner can start an automation from the event and use its fields in
  conditions and in the text of a mail.
- Server only. `events` is on the client from `createClient`, never on
  `forRequest()`, and the platform refuses an emit that carries a signed-in
  person (`server_only`): an event is something your server decided.
- Test traffic triggers nothing: the call answers `{ ignored: 'test' }` and no
  automation runs.
- An app may emit 1,000 events a day. Past that the call throws a
  `RateLimitError` with the code `event_quota`, without retrying.
- Pass `{ idempotencyKey }` as the third argument so a retried emit counts
  once.
- `mp.events.summary({ events, from?, to? })` counts the app's own customer
  events per week and the customers behind them (`newCustomers`,
  `returningCustomers`): the numbers for a section of the owner's report.
  Counts only, never a customer's rows or another app's events; test rows do
  not count. At most 26 weeks. Server only, and it needs a platform release
  that is not live yet.
- An event may name the field that holds the customer's id (`customer`) and
  the one that holds the portal user who did it (`recordedBy`) in
  `marcapony.json`. The platform then refuses an emit whose customer field is
  missing or is not a customer of the account, or whose `recordedBy` field is
  not a portal user of the account, and writes the event to the customer's
  event log too. In test mode such an emit is stored as a test row, kept for
  7 days, and starts no automation; the call still answers
  `{ ignored: 'test' }` without an `id`. Both keys need a platform release
  that is not live yet. See the CLI's README.

### `actionsHandler`

An automation step, the owner's AI assistant or a team member can call an
action the app declares. The platform sends the call to the app's server, and
`actionsHandler` answers it:

```ts
import { Hono } from 'hono'
import { ActionError, actionsHandler, createClient } from 'marcapony-sdk'

const app = new Hono<{ Bindings: Env }>()
app.all('/_actions/*', (c) => {
  const mp = createClient({
    apiKey: c.env.MARCAPONY_API_KEY,
    baseUrl: c.env.MARCAPONY_API_URL,
    appId: c.env.MARCAPONY_APP_ID,
  })
  return actionsHandler(mp, {
    actions: {
      add_points: async (input, ctx) => {
        const customer = await findCustomer(String(input.customerEmail))
        if (!customer) throw new ActionError('unknown_customer', 'No customer has this e-mail', 404)
        const balance = await addPoints(customer, Number(input.points))
        await ctx.mp.events.emit('points_added', { balance })
        return { balance }
      },
    },
  })(c.req.raw)
})
```

- **Where.** `POST <basePath>/<action>`; `basePath` is the manifest's
  `actionsPath`, `/_actions` by default.
- **Proof of origin.** Every call carries a short-lived signed token in
  `x-marcapony-action`. The handler answers only a call the platform signed
  for this app, this action and exactly this body; anything else gets a 401
  and never reaches your code. A call made for a team member also carries
  that member's identity, and the token names the member, so the identity
  cannot be swapped for another person's: an identity the token does not
  name, or a token that names a member without an identity, is refused. A
  call an automation made never carries one. It needs `appId` on the client.
- **Input.** The first argument is the `input` object. The platform has
  checked it against the action's declared `input` before the call.
- **Context.** `ctx.caller` is `automation`, `agent` or `member`.
  `ctx.member` is the verified team member when a person called an action of
  a team app (check `ctx.member.can('points.manage')` yourself for anything
  beyond the action's own `permission`), else null. `ctx.automationId` and
  `ctx.runId` name the automation run. `ctx.request` is the call itself, so
  `ctx.mp.forRequest(ctx.request)` acts as that member.
- **`ctx.mp`.** Use it instead of your own client inside a handler. It sends
  the call's `x-marcapony-chain` depth back with every request, so an event
  the handler emits is known to be caused by this call and an event and an
  action cannot keep triggering each other without end. It also sends the
  call's id (`x-marcapony-call`), so the owner's account map shows which of
  your actions emits which event. Emits made with another client carry
  neither. Emits through `ctx.mp` keep both headers even after the handler has
  answered (for example in `waitUntil`), so they still count as caused by the
  call.
- **Answer.** Return the action's declared `output` values, or nothing. The
  handler answers `200 { output }`. Throw an `ActionError(code, message,
  status?)` to refuse. A failed platform call the handler did not catch (a
  `MarcaponyError` from `ctx.mp`) is answered as 502 with the platform's code
  and message; any other error becomes a 500 without its message.
  Errors are `{ error: { code, message } }`.
- **Limits.** A call must answer within 10 seconds, and the body and the
  answer are at most 64 KB each. Three failed runs in a row pause the
  automation.

## Library items

An app can contribute components to the account's business library
(`libraryItems` in `marcapony.json`, version 3); the owner places them on
pages. For an item declared without `component`, the app's server sends each
version itself:

```ts
import { IncompatibleInputsError, LibraryCompileError, ValidationError } from 'marcapony-sdk'

try {
  const result = await mp.libraryItems.write(
    'price-list',
    {
      sourceJsx: 'export default function PriceList({ title }) { return <h2>{title}</h2> }',
      sourceCss: 'h2 { margin: 0 }',
      inputs: [{ key: 'title', type: 'text', label: 'Title', value: 'Prices' }],
      previewInputs: { title: 'Our prices' },
    },
    { idempotencyKey: `price-list-${revision}` },
  )
  if (!result.simulated && result.failedPlacements.length > 0) {
    // These placed sections did not compile with their own inputs and keep the previous version.
  }
} catch (error) {
  if (error instanceof LibraryCompileError) console.error(error.diagnostics.compile)
  else if (error instanceof IncompatibleInputsError) console.error(error.diagnostics.incompatible)
  else if (error instanceof ValidationError) console.error(error.details)
  else throw error
}
```

- **Body.** `sourceJsx` (at most 200 KB), `sourceCss` (at most 100 KB,
  default empty), `inputs` (at most 50, the library item input format, the
  same as a packaged `inputs.json`) and optional `previewInputs`, values for
  the library thumbnail and the check compile; each of its keys is one of
  `inputs`.
- **Answer.** `{ id, key, version, state, unchanged, sectionsUpdated,
  failedPlacements }`. The version reaches the drafts of every section placed
  from the item; the live site changes when the owner publishes. Sending the
  component the item already holds changes nothing (`unchanged: true`). In
  test mode the write is applied for real, unlike other test-mode writes:
  the item and the drafts of its placed sections get the version, so you can
  see it in the page builder, and the answer carries `testMode: true`. A
  test-mode version never goes live on its own; the dashboard marks it until
  a live-mode write replaces it.
- **Refusals.** A refused version leaves the item as it was.
  `ValidationError` (422 `validation_failed`): the lint, the AST check or the
  inputs, with the finding in `details` (`lint`, `ast`, `inputs` or
  `templateFeature`). `LibraryCompileError` (422 `compile_failed`): the check
  compile, with `compile` and `diagnostics`. `IncompatibleInputsError` (422
  `incompatible_inputs`): the version removes or retypes an input, a group
  field or a select option that a placed section fills (`incompatible`), or
  adds an input without a default `value` (`withoutDefault`); keep the old
  keys and add new ones instead. `PackageItemError` (409 `package_item`): the
  item ships with the app's releases. `NotFoundError`: the key is not
  declared in the app's live `marcapony.json`, or its item was removed (deploy
  again, or use "Apply" on the app page to recreate it).
  `RateLimitError`: more than 10 writes per item or 60 per account in an
  hour.
- **Who.** The `library:write` permission, which a deploy that declares an
  item without `component` gives the app's key; the server of an
  account-wide app; the key of the app's primary environment; and only a
  Marcapony listing or an app of the account itself.

## License

Proprietary: free to install, bundle into your own applications, and ship those
applications anywhere; not to republish as a standalone package. See
[LICENSE.md](./LICENSE.md).
