# Changelog

All notable changes to `marcapony-sdk` are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The SDK is 0.x, so a
minor release may contain breaking changes; each one is listed below.

## [0.34.0] - 2027-01-01

### Added

- `ctaMode: 'quote'` in `CreateProductInput` and `UpdateProductInput`. On the
  product's page a signed-in customer asks for a quote; while the account does
  not take quote requests, the page shows the contact form. `'buy'` and
  `'contact'` work as before.

## [0.33.0] - 2026-12-31

### Added

- Product requests of the signed-in customer: `me.deals.create(input, { idempotencyKey })`,
  `me.deals.list({ page, perPage })` and `me.deals.get(id)`. A request names
  products and quantities, never a price. At most 10 an hour per customer, then
  `RateLimitError`. In test mode the input is checked and the whole request
  comes back with `simulated: true`. Scopes `deals:write` and `deals:read`,
  grants `deals.own.create` and `deals.own.read`. Types
  `CreateCustomerRequestInput`, `CreateCustomerRequestItem`, `CustomerRequest`,
  `CustomerRequestItem` and `CreatedCustomerRequest`.
- The quotes sent to the signed-in customer, to read only:
  `me.quotes.list({ page, perPage, status })` and `me.quotes.get(id)`. The
  customer accepts and pays in the portal, at `portalPath`. Scope `quotes:read`,
  grant `quotes.own.read`. Types `CustomerQuote`, `CustomerQuoteDetail`,
  `CustomerQuoteItem`, `CustomerQuoteStatus`, `CustomerQuotePayment` and
  `ListCustomerQuotesParams`.

## [0.32.0] - 2026-12-29

### Added

- E-mail code before an invite is booked. `ReservationInvite.verification`
  (`{ required, sentTo }`, `sentTo` masked), `mp.reservationInvites.requestCode(token)`
  (e-mails a 6-digit code, sent once and never retried),
  `mp.reservationInvites.checkCode(token, code)` (answers a proof valid for 30
  minutes) and the `proof` option of `mp.reservationInvites.book()`, sent in
  the `x-marcapony-invite-proof` header (`INVITE_PROOF_HEADER`). Types
  `ReservationInviteVerification`, `ReservationInviteCodeSent`,
  `ReservationInviteProof` and `BookReservationInviteOptions`.
- Errors `InviteCodeInvalidError` (`verification_code_invalid`, with
  `attemptsRemaining`) and `InviteCodeExpiredError`
  (`verification_code_expired`, `verification_code_exhausted`). A booking
  without a valid proof throws `VerificationRequiredError` (status 403).
  `verification_unavailable`, `verification_not_required` and
  `test_recipients_missing` are a `ConflictError`, and
  `verification_send_failed` a `ServerError`.

### Changed

- `ReservationInvite` has the new optional `verification` field. A platform
  that does not send it yet leaves it undefined: read it as
  `invite.verification?.required === true`.

## [0.31.0] - 2026-12-23

### Added

- `marcapony-sdk/host-protocol`: the messages between a framed app and its
  host, with no dependencies. Message types (`MESSAGE_TYPES`) and payload
  types, `Capability` and `CAPABILITIES`, `BRIDGE_VERSION`, the theme keys
  (`THEME_COLORS`, `THEME_COLOR_KEYS`, the portal's and the dashboard's in
  one list), `LIMITS`, the path rule (`isSafeAppPath`, `appPathProblem`) and
  `isNotificationCategoryId`.
- Host bridge version 2 in `connectHost()`: the greeting is
  `mp:ready { bridge: 2 }` and a version 2 host answers with `mp:init`
  naming its surface and capabilities. Against an older host the version 1
  behaviour stays.
- `host.bridgeVersion`, `host.capabilities()`, `host.visible` and
  `host.onVisibility(callback)` (from `mp:visibility` and the tab's own
  visibility).
- `host.reportLocation(path)`, `host.trackLocation()` (`mp:location` on
  every history change, `mp:navigate` to a version 1 host) and
  `host.onGo(callback)` (`mp:go`).
- `host.openInNewTab(path?)` (`mp:open-tab`, resolves `'opened'`,
  `'blocked'` or `'unsupported'`), `host.openExternal(url)` (https only,
  `noopener`), `host.requestNotifications({ category, optInUrl? })`
  (`mp:notifications`) and `host.onViewport(callback)` / `host.viewport`
  (`mp:viewport`).
- `HostSurface` has `'site'`, for a host that frames the app in a site
  section.
- `mp.notifications.send(input)` on the server client: notifies one customer
  in the portal inbox and by push. Types `NotificationInput`,
  `SentNotification`, `NotificationsResource`. Errors
  `NotificationCategoryError` (`category_unknown`) and `NoPortalUserError`
  (`no_portal_user`); `scope_missing` is an `InsufficientScopeError`,
  `quota_exceeded` a `RateLimitError` that is never retried, and any other
  400 `invalid_*` code a `ValidationError`.

### Changed

- In the portal, `toast`, `confirm` and `open` reach a host that lists them
  in `capabilities()`; before, they were dropped there. `confirm` resolves
  false at once only where the host cannot ask.
- `navigate(path)` uses the stricter path rule of `host-protocol` (no `//`,
  `.` or `..` segment or encoded dot, slash or backslash in the path part,
  at most 1,000 characters) and logs a path it drops. Hosts refused such
  paths already.
- `applyTheme()` also writes `--card-foreground`, `--secondary`,
  `--secondary-foreground`, `--accent`, `--accent-foreground`,
  `--destructive-foreground` and `--input` when the host sends them.
- A locale such as `en-US` from a host is read as `en`.
- The path rule refuses `//` anywhere, a query included: encode an address
  carried in a query (`?next=https%3A%2F%2F...`).
- `notifications.send` sends `idempotencyKey` in the body only, not as an
  `Idempotency-Key` header, so a send refused while the scope waits, before
  the customer has a portal account or after the day's quota can be tried
  again with the same key.

### Migration

- A portal app's frame gets only the browser features its live version
  declares in `browserFeatures` (see the CLI). Until this release every
  portal app got the camera; the version live at the release keeps it, but
  the next deploy without `"camera"` in `browserFeatures` loses it. Add
  `"camera"` before that deploy; it is granted again without a new approval.

The bridge version 2 calls need a platform release that is not live yet; until
then the hosts answer as version 1. `notifications.send` needs a platform
release that is not live yet.

## [0.30.1] - 2026-12-23

### Changed

- The README and the doc comments name `"accounts": "customers"`, the new name
  of `"accounts": "portal"` in `marcapony.json`. Nothing in the SDK changes.

## [0.30.0] - 2026-12-21

### Added

- `options().emailDelivery`: what the sign-in e-mail carries, `code`, `link`
  or `both`, as the business chose. Platforms that do not say read as `both`.
  Type `EmailDelivery`.
- `sendCode(email, { returnTo })`: where the e-mailed link brings the visitor
  back to. Defaults to the page they are on, hash route included; anything but
  a path that starts with one `/` throws `TypeError`.
- `auth.waitForSignIn({ signal, intervalMs, timeoutMs })`: resolves once the
  visitor has opened the e-mailed link in this browser (signed in, or
  `needsProfile`), or `{ signedIn: false }` after the timeout (15 minutes).
  Type `WaitForSignInOptions`.

### Changed

- `SignInOptions` has the new required field `emailDelivery`. Code that builds
  a `SignInOptions` itself (a fallback offer, a test) must add it.
- With `emailDelivery: 'link'` the e-mail has no code. An app that always
  shows a code field should show "open the link" instead and call
  `waitForSignIn()`.
- The e-mailed link now lands on the page `sendCode` was called from instead
  of the app's root, on platforms that support it.

## [0.29.0] - 2026-12-20

### Added

- `options().signUpForm`: what the portal's sign-up asks for, so an app can
  ask for it in place. `{ profile: { name, username, password }, fields }`,
  or null when registration is not open. Types `SignUpForm`, `SignUpProfile`,
  `SignUpField`, `SignUpFieldType`.
- `verifyCode()` answers `{ signedIn: false, needsProfile: true, fields,
  expiresAt }` for a correct code, a new address and a sign-up that asks for
  more than the e-mail. Type `VerifyCodeResult`.
- `options({ locale })` and `verifyCode(email, code, { locale })`: the
  language of the sign-up field labels. Type `LocaleOptions`.
- `auth.completeSignUp(fields)`: finishes that sign-up and signs the visitor
  in. Throws `SignUpError` (a `BrowserAuthError`) with `code`
  `invalid_field`, `username_taken` or `pending_expired`.
- `auth.usernameAvailable(name)` and `auth.changeUsername(name)`. Type
  `UsernameAvailability`. `usernameAvailable` throws `RateLimitedError`
  (`retryAfterSeconds`) on a 429; the sheet waits that long before checking
  again. `changeUsername` throws `BrowserAuthError` (401) without a session.
- `signUpSheet(options)` in `marcapony-sdk/browser`: the sign-up fields in an
  accessible dialog (a bottom sheet on narrow screens), styled with
  `--mp-sheet-*` CSS variables. Types `SignUpSheetOptions`,
  `SignUpSheetResult`, `SignUpSheetMessages`.
- `validateUsername()`, `foldUsername()`, `checkSignUpField()`, `RESERVED_USERNAMES`,
  `USERNAME_MIN_LENGTH`, `USERNAME_MAX_LENGTH`.
- `Identity.username` on the server, `username` in the signed-in state of
  `auth.me()` and `MeProfile.username` (`me.profile.get()`): the customer's
  username, or null.
- `auth.me()` answers `{ signedIn: false, needsProfile: true }` while a
  sign-up proven by the e-mail link waits for its fields: ask for
  `options().signUpForm.fields` and call `completeSignUp()`.

### Changed

- `SignInOptions` has `signUpForm` and the signed-in `SignedInState` has
  `username`. A hand-written value of either type must set them now (`null`
  is fine).
- Upgrade and handle `needsProfile` before the business turns on a sign-up
  profile that asks for fields (a username, say). Until then a correct code
  for a new address reads as a wrong one: 0.28 and earlier answer
  `{ signedIn: false }` for it, and on 0.29 code that only reads `signedIn`
  does the same.

These need a platform release that is not live yet.

## [0.28.0] - 2026-12-19

### Added

- `detectAppBase()` in `marcapony-sdk/browser`: `/_apps/<slug>` when the page
  is on a site's app mount, `''` on the app's own hostname and on a server.

### Changed

- `createBrowserAuth()` without a `base`, and so the ready-made `auth`, reads
  the page's address on each call and uses `detectAppBase()`. Code written for
  the app's own hostname works unchanged under a site's `/_apps/<slug>`
  address. An explicit `base` (`''` included) still wins.
- `signOut()` resolves to `{ portalSignedOut: boolean }` instead of nothing:
  true when signing out under a site's address also ended the visitor's
  session in the site's customer account. A hand-written `BrowserAuth` stub
  must return that object now. When the visitor stays signed in through the
  site's customer account, the answer also carries `signedOut: false` and
  `reason: 'portal_session'`. A 503 answer (the site's customer account could
  not be reached) throws `BrowserAuthError`. Type `SignOutResult`.
- `options()` passes on `signUpUrl`, where new visitors register when
  `signUp` is `hosted` and registration is on another domain. Only `http(s)`
  addresses are passed on.

The sign-in routes under a site's address need a platform release that is not
live yet.

## [0.26.0] - 2026-12-19

### Added

- `forRequest(request).staff.customerRecords(customerId)(collection)` with
  `get`, `list` and `put`: a staff member keeps a customer's own records for
  them (a loyalty card at the till). `put` takes `createOnly` (write only when
  the key is free) or `ifVersion`. Type `StaffRecordCollectionClient`,
  `StaffPutRecordOptions`.
- `forRequest(request).staff.customers.search(q)`: a manager finds a customer
  who has no QR with them; hints only. Type `StaffCustomerMatch`.
- `events.summary({ events, from, to })`: weekly counts of the app's own
  customer events. Types `EventSummary`, `EventSummaryWeek`,
  `EventSummaryParams`.

## [0.25.0] - 2026-12-17

### Added

- `ScopePendingError`, a subclass of `InsufficientScopeError`: the app declared
  the scope in `apiScopes` and the business owner has not approved it yet
  (`insufficient_scope` with `details.pending: true`). Code that catches
  `InsufficientScopeError` keeps working.
- `SimulatedWrite.scopePending`: a test-mode write whose scope is still
  waiting for the owner's approval.

These need a platform release that is not live yet.

## [0.24.0] - 2026-12-17

### Added

- `forRequest(request).me.customerPass.issue()`: a 60-second pass the
  signed-in customer shows as a QR code at the till.
- `forRequest(request).staff.customerPass.verify(token)`: who is at the till,
  for a staff member (a portal user whose role the business marked as a staff
  role).
- `Identity.staffRole`: the staff role the person acts under, or null.
- Types `CustomerPass` and `VerifiedCustomerPass`.
- `libraryItems.write(key, version)`: the app's server writes a new version of
  a library item the app declared in `libraryItems` (manifest 3). In test mode
  the write reaches the item and its drafts and answers `testMode: true`.

These need a platform release that is not live yet.

## [0.23.0] - 2026-12-13

### Changed

- README: `events.emit()` for an event that declares `customer` or
  `recordedBy` in `marcapony.json`. The emit is refused when the customer field
  is missing or is not a customer of the account, or when `recordedBy` is not a
  portal user of the account; in test mode it is stored as a test row for 7
  days, starts no automation and still answers `{ ignored: 'test' }`. The
  SDK's API does not change. Both keys need a platform release that is not
  live yet.

## [0.22.0] - 2026-12-10

### Added

- `marcapony-sdk/host`: `connectHost()` for an app shown inside the Marcapony
  dashboard. It follows the dashboard's theme and language (`host.theme`,
  `host.locale`, `host.applyTheme()`, `host.onChange()`) and can set the page
  title, move the dashboard to a path of the app, show a toast, ask for a
  confirmation, open a customer, order, reservation or product, hand a prompt to
  Marco and report that the app has no identity. Outside a frame every call does
  nothing and `confirm` falls back to `window.confirm`. Inside the portal
  `confirm` resolves `false`, because a framed page cannot open the browser's
  dialog: draw your own there.
- `marcapony-sdk/ui.css`: a style kit for dashboard apps. Plain CSS with the
  dashboard's theme tokens and the classes `mp-page`, `mp-title`, `mp-btn`,
  `mp-input`, `mp-list`, `mp-table`, `mp-notice`, `mp-empty` and more, in the
  `mp-kit` cascade layer.
- `identity()` exposes `surface`: `'dashboard'` for a team member using the app
  inside the dashboard, `'portal'` otherwise.

## [0.21.0] - 2026-12-07

### Added

- `actionsHandler`: `ctx.mp` sends the action call's id (`x-marcapony-call`)
  back with every request, next to the chain depth. An event emitted while
  handling the call is then linked to the action that caused it, and the
  owner's account map shows which action emits which event. Emits made with
  another client carry no id; emits through `ctx.mp` carry it even after the
  handler has answered (for example in `waitUntil`). A header
  that is not a lowercase UUID is not forwarded. `CALL_HEADER` is exported.

## [0.20.0] - 2026-12-05

Both additions need a platform release that is not live yet. Until it is,
`events.emit()` answers `NotFoundError` and no action call reaches the app.

### Added

- `events.emit(name, data?, { idempotencyKey? })`: says that something
  happened in the app, so the owner's automations can react. `name` is an
  event the app declares under `events` in `marcapony.json` and `data` holds
  the fields that event declares. Server only: it is not on `forRequest()` and
  not in `marcapony-sdk/browser`. From a test environment, or while the app is
  in test mode, the call answers `{ ignored: 'test' }` instead of throwing.
  The daily limit is raised as a `RateLimitError` with the code `event_quota`
  (exported as `EVENT_QUOTA_CODE`) and is never retried. `EmittedEvent`,
  `EventData` and `EventsResource` are exported.
- `actionsHandler(mp, { actions, basePath? })`: a ready request handler for
  the actions an app declares under `actions` in `marcapony.json`. The
  platform calls `POST <actionsPath>/<action>`; the handler answers only a
  call whose `x-marcapony-action` token the platform signed for this app, this
  action and exactly this body, and that has not run out. A call made for a
  team member is answered only when the token names the member of the
  identity beside it. A handler gets the
  input and a context with `caller` (`automation`, `agent` or `member`),
  `member` (the verified team member when a person called), `automationId`,
  `runId`, `request` and `mp`, a client that sends the call's
  `x-marcapony-chain` depth back with every request. It answers
  `200 { output }`, or `{ error: { code, message } }` with the status;
  `ActionError` refuses with your own code, and an uncaught platform error is
  answered as 502 with the platform's code. Needs `appId` on the client.
  `ACTION_HEADER`, `CHAIN_HEADER`, `ActionCaller`, `ActionContext`,
  `ActionHandler`, `ActionOutput` and `ActionsHandlerOptions` are exported.
- `PermissionDeniedError` for `server_only` (status 403).

### Changed

- `identity()` and `actionsHandler` read one cached key set. An identity token
  is never accepted as an action token, nor an action token as an identity.

## [0.19.0] - 2026-12-04

### Added

- `Availability.weeklyHours`: the weekly opening hours behind the grid, per
  weekday (`mon` … `sun`), `null` when closed or a list of
  `{ open: 'HH:MM', close: 'HH:MM' }` ranges in the availability's
  `timezone`. Optional, since a platform that does not send it yet leaves it
  out. `WeeklyHours`, `Weekday` and `OpeningRange` are exported.
- `InsufficientScopeError.scope`: the scope the key lacks, read from the
  error's details or its message; null when the answer names none.

## [0.18.0] - 2026-12-04

### Added

- `reservationInvites.get(token, { from?, to? })` and
  `reservationInvites.book(token, { date, time }, { idempotencyKey? })`: the
  page a customer opens from a booking invite link. The business sets the
  customer, the topic and the length; the page shows them and the open times,
  and the customer picks only the time. The token travels in the
  `x-marcapony-invite-token` header (exported as `INVITE_TOKEN_HEADER`),
  never in the URL; a token that is not shaped like one is answered with
  `NotFoundError` without a request. Needs the new `reservation-invites:use` scope.
  `ReservationInvite`, `ReservationInviteBooking`, `ReservationInviteQuery`,
  `BookReservationInviteInput` and `BookedReservationInvite` are exported.
- `InviteExpiredError` for `invite_expired` (status 410). `slot_taken` and
  `change_window_closed` are raised as `ConflictError`.

## [0.17.0] - 2026-12-03

### Added

- `availability.list({ from, to, bookableResourceId? })`: open and taken
  booking times per day (at most 31 days per call), for an app that lets a
  visitor pick a time. It says only whether a time is open; a booked, a
  blocked and a past slot are all `available: false`, and nothing about the
  bookings behind them is returned. Needs the new `availability:read` scope,
  so a visitor-facing booking app no longer needs `reservations:read`.
  `Availability`, `AvailabilityDay`, `AvailabilitySlot` and
  `AvailabilityQuery` are exported.

## [0.16.0] - 2026-12-02

### Added

- `business.get({ locale? })`: the business record (`BusinessInfo`) from
  `GET /ext/v1/business`. Every text field is resolved for one locale, and a
  field the owner never wrote is `null`. Needs the `business:read` scope.
  `BusinessInfo`, `BusinessContact`, `BusinessLink`, `BusinessFaq` and
  `BusinessTone` are exported.
- `Product.imageUrls` and `Product.coverImageUrl`: ready-to-use image URLs for a
  product's pictures. Both are optional in the type because an older API
  does not send them.

## [0.15.0] - 2026-12-02

### Added

- `site.theme()`: the website's active theme (`SiteTheme`), so an app can
  look like the business's own site. Colours come as `rgb(R G B)` strings
  under the same names the customer portal sends a framed app as `mp:theme`,
  plus `radius`, the heading and body font families and a Google Fonts
  stylesheet URL that loads them. An account without a theme answers the
  platform default. Needs the `site:read` scope. `SiteTheme`,
  `SiteThemeColors` and `SiteThemeColor` are exported.

## [0.14.0] - 2026-11-28

### Added

- `marcapony-sdk/browser`: sign-in helpers for an app's own interface.
  `auth.options()`, `auth.sendCode(email, { locale })`,
  `auth.verifyCode(email, code)`, `auth.me()`, `auth.signOut()` and
  `auth.signInUrl({ returnTo, provider })`, plus `createBrowserAuth({ base })`
  for an app served under a path. They call routes the platform serves on the
  app's address for a portal app on runtime `2026-12` or newer. The entry has
  no dependencies and imports nothing from the server client.
- `auth.me()` answers `access` for a signed-in visitor: false when the business
  has not given them this app, so the interface can say so instead of showing
  a signed-in state the server will not honour.
- `BrowserAuthError`, `BrowserAuth`, `BrowserAuthOptions`, `SignInOptions`,
  `SignedInState`, `SendCodeOptions` and `SignInUrlOptions` from the same
  entry.

## [0.13.1] - 2026-11-27

### Added

- `meta.lastFedAt` and `meta.lastFeedStatus` on a shared collection's list
  page, filled when an automation feed writes the collection. The page meta
  type is exported as `RecordPageMeta`.

## [0.13.0] - 2026-11-23

### Added

- Marketplace sellers: `forRequest(request).me.products` (`list`, `get`,
  `create`, `update`, `variants`, `setVariants`, `submit`, `unpublish`,
  `delete`) and `me.media.upload(bytes, options)`, through the
  `products.own.read` and `products.own.write` grants.
- `SellerProduct`, `SellerProductInput`, `UpdateSellerProductInput`,
  `ListSellerProductsParams`, `HeldVariantsResult`, `SellerImage`,
  `SellerImageUploadOptions`, `SellerImageType`, `SELLER_IMAGE_MAX_BYTES` and
  `ProductReviewStatus`.
- `reviewStatus` on `Product` for an app that manages products.
- The transport sends raw bytes with their own content type; such a request is
  retried only with an idempotency key, like any other write.

## [0.12.0] - 2026-11-23

### Added

- Product management for an `account` app with the `products:write` scope:
  `products.create`, `products.update` (partial), `products.publish`,
  `products.unpublish` and `products.delete`.
- Variants: `products.variants(id)`, `products.setVariants(id, { combinations })`
  and `variantTypes.list()`. They need the variants plugin.
- `products.list` filters: `categoryId`, `search`, `locale`, `stockStatus`,
  and, for an app that manages products, `status`, `createdVia` and
  `createdByCustomerId`.
- `sku` and `tags` on `Product`, and `createdVia`, `createdByCustomerId` and
  `createdByAppId` for an app that manages products.
- `ProductStatus` (`Draft`, `Published`, `Archived`).
- `forRequest(request).products`, `.categories` and `.variantTypes` for a team
  member: a team app manages products with the member's own role, through
  the `products.read` and `products.write` grants.

## [0.11.1] - 2026-11-23

### Added

- `slug` on `CreatePostInput` and `UpdatePostInput`. A published post keeps its
  slug when its title changes; send `slug` to rename it.
- `authorId` on `CreatePostTranslationInput`. Omitted, the translation keeps
  the original post's author.
- `imageId` and `categoryIds` on `CreatePostTranslationInput`. Omitted, the
  translation uses the original's cover image and has no categories.
- `translations` on `BlogAuthor`, `CreateBlogAuthorInput` and
  `UpdateBlogAuthorInput`: the author's title and bio per locale.

### Changed

- `UpdatePostInput.imageId`, the event fields and
  `UpdateBlogCategoryInput.description` accept `null`, which clears them.

## [0.11.0] - 2026-11-20

### Added

- `records<T>(name)` and `forRequest(request).records<T>(name)`: shared
  collections, declared with `"scope": "shared"`, whose records belong to the
  app instead of one customer. Same calls as `me.records`.
- Error code `write_not_allowed` (`PermissionDeniedError`).

## [0.10.0] - 2026-11-15

### Added

- `forRequest(request).me.records<T>(name)`: JSON records a customer app in the
  portal keeps for the signed-in customer, in a collection declared under
  `collections` in `marcapony.json`. `get(key)` answers null for a missing
  record, `list(params)` pages by cursor and filters by one declared index
  (`eq`, `prefix`, `gte`, `lte`), `put(key, data, { ifVersion })` creates or
  replaces, `create(data)` uses a generated key and `delete(key)` resolves
  false when there was nothing to delete. A stale `ifVersion` throws
  `ConflictError`.
- Error codes `collection_not_found` (`NotFoundError`), `index_not_declared`
  (`ValidationError`) and `index_building` (`ConflictError`), and a new
  `CollectionFullError` for `collection_full` (the customer holds `maxRows`
  records in the collection).
- The records calls need an app permission that grants `records.own.read`
  (reads) or `records.own.write` (writes), assigned to customers by the owner.

## [0.9.0] - 2026-11-09

### Added

- `renderPersonaMarkdown(text)`: renders a character's answer, which is
  Markdown, as safe HTML. Only the subset characters write becomes markup:
  paragraphs and line breaks, bold, emphasis, strikethrough, inline code,
  links, bare http(s) URLs and one level of bullet or numbered lists.
  Everything else, raw HTML included, is escaped text. Links open in a new tab
  with `rel="noopener noreferrer"`; only http, https, mailto, tel and relative
  URLs become links, and any other scheme leaves just the label.
- `personaMarkdownToText(text)`: the same answer as plain text, with a link
  written as `label (url)`.
- Both are also exported from `marcapony-sdk/markdown`, for browser bundles
  that need nothing else from the SDK.

## [0.8.0] - 2026-11-08

### Added

- `personas`: conversations with the account's characters from an app's
  server. `list()` and `get(slug)` read the characters granted to the app;
  `start(slug, options)` begins a conversation and
  `resume(slug, id, { history, storesTranscripts, endUser })` continues a
  stored one without a request. A chat has `send` (the whole answer), `stream`
  (the answer as events), `report`, `verify` and `transcript`. Needs the
  `personas:chat` scope. Only on the client from `createClient`, not on
  `forRequest()`.
- `chat.endUser`: a conversation started with `endUser` belongs to it, and
  every later call (message, verify, report, transcript) must name the same
  one or answers `NotFoundError`. The chat sends it for you; pass it to
  `resume` as `{ endUser }`.
- `chat.history`: the signed entries each message carries when the character
  keeps no transcript, at most 30. Visitor messages are kept up to
  `PERSONA_HISTORY_MAX_USER_CHARS` (2,000) characters and answers up to
  `PERSONA_HISTORY_MAX_ANSWER_CHARS` (32,768). A failed turn adds nothing.
- Messages are never sent twice, with one exception: when the API refuses the
  history (`invalid_history`), a chat from `start` begins a new conversation
  with the same options and sends the message there once, so `chat.id`
  changes. A chat from `resume` throws `ValidationError` instead.
- `personasHandler(mp, options)`: a request handler for the app's own chat
  route. It keeps an anonymous visitor id in a signed `mp_eu` cookie (signed
  with `MARCAPONY_APP_SECRET`) and names it on every call, forwards messages
  and history, streams answers through, passes `Retry-After` on to the
  browser, and supports an optional Turnstile check. `clientIp` sets where the
  visitor's address comes from; the default, `cf-connecting-ip`, is only
  trustworthy on Cloudflare.
- Error classes `PersonaUnavailableError`, `PersonaLimitError` and
  `VerificationRequiredError`, and the `PERSONA_LIMIT_CODES` list.
  `invalid_history` maps to `ValidationError` and `service_unavailable` to
  `ServerError`.

### Changed

- No request is retried on a character limit or pause (`PersonaLimitError`,
  `PersonaUnavailableError`), whatever its status. Other retries are
  unchanged, including waiting for `Retry-After` before an idempotent call is
  sent again.
- Every request sends `Accept: application/json`.

## [0.7.1] - 2026-10-31

### Changed

- Source formatted with Biome and built from a shared compiler config. No
  change to behaviour or types.

## [0.7.0] - 2026-10-31

### Changed

- Creates and status updates that resolved to `unknown` now resolve to typed
  records: `reservations.create` to `CreatedReservation`,
  `reservations.updateStatus` to `ReservationStatusChange`, `orders.create` to
  `CreatedOrder`, `paymentLinks.create` to `CreatedPaymentLink` (with the
  `paymentUrl` to send the customer) and `formSubmissions.create` to
  `FormSubmissionReceipt`, each wrapped in `WriteResult<T>`. The same applies
  to the reservation calls of `forRequest()` for team members, and
  `forRequest().me.reservations.create` and `.cancel` now resolve to
  `WriteResult<OwnReservation>` and `WriteResult<{ id, status }>`: writes made
  while the owner previews an app are simulated too. Code that cast
  these results may need its casts removed.
- `WriteResult<T>` is either the saved record or, in test mode (where every new
  app starts), a `SimulatedWrite<T>`: the input echoed back with an id,
  timestamps and `simulated: true`, without the fields the server computes
  (no `paymentUrl` on a simulated payment link). Check `result.simulated`
  before reading those fields.
- `posts.delete`, `blogAuthors.delete` and `blogCategories.delete` resolve to
  `void`. Their response bodies differed between resources and were never part
  of the contract.
- Retries wait a random time between zero and the exponential backoff (full
  jitter), so many clients failing together do not retry in step. A
  `Retry-After` from the server is still honored up to 60 seconds.

### Fixed

- Every record id and locale in a request path is now percent-encoded as one
  path segment, and an empty, `.` or `..` id throws before any request is
  sent. Before, most account calls (`products.get`, `posts.get`,
  `blogAuthors.get`, `media.get` and others) put the id into the path as given,
  so an id containing `/`, `?` or `..` could reach a different route.
- Trailing slashes on `baseUrl` are all removed, not only the last one.

### Added

- Exported resource types (`ProductsResource`, `PostsResource`, and one per
  resource group) and `ListPostsParams`, so a function can accept one part of
  the client.

## [0.6.0] and earlier

Not recorded here; see the repository history.
