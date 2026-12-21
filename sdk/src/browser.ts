/**
 * Browser helpers for sign-in inside an app. They call routes the platform
 * serves on the app's own address under `/_marcapony/`, so there is no key and
 * nothing to configure: the visitor's session is a cookie the app's code never
 * sees. Import from `marcapony-sdk/browser`; the server client stays in
 * `marcapony-sdk`.
 *
 * The routes exist for an app that uses portal accounts (`"accounts":
 * "portal"` on a public app, or a portal app) on runtime `2026-12` or newer.
 * The app is served on its own hostname and also under a site's
 * `/_apps/<slug>` address; without a `base`, the helpers find out which one
 * the page is on when they are called (`detectAppBase`).
 */

import { type UsernameProblem, validateUsername } from './username.js'

/** What the account offers to a visitor who is not signed in. */
export interface SignInOptions {
  /** Whether a code can be sent to an e-mail address from inside the app. */
  emailCode: boolean
  /**
   * What the sign-in e-mail carries: `code` a six-digit code, `link` a sign-in
   * link only, `both` the two. With `link` there is no code to ask for: tell
   * the visitor to open the link and wait for it (`waitForSignIn()`).
   * Platforms that do not say read as `both`.
   */
  emailDelivery: EmailDelivery
  /**
   * What happens to an address without an account: `app` creates one when the
   * code is correct, `hosted` means registration needs the full sign-in page
   * (`signInUrl()`), `closed` means the business invites its customers itself.
   */
  signUp: 'app' | 'hosted' | 'closed'
  /** Whether the full sign-in page offers Google. */
  google: boolean
  /**
   * Where a new visitor registers when `signUp` is `hosted` and registration
   * is not on this site (a site's `/_apps/<slug>` address whose customer
   * accounts live on a domain of their own). Link new visitors there instead
   * of `signInUrl()`. Absent otherwise.
   */
  signUpUrl?: string
  /**
   * What a sign-up asks for, so the app can ask for it in place
   * (`signUpSheet()`, or its own form). Null when registration is not open,
   * and on platforms that do not describe it.
   */
  signUpForm: SignUpForm | null
}

/** What the sign-in e-mail carries. */
export type EmailDelivery = 'code' | 'link' | 'both'

/** What the portal's sign-up asks for besides the e-mail address. */
export interface SignUpProfile {
  /** First and last name. */
  name: 'off' | 'optional' | 'required'
  username: 'off' | 'optional' | 'required'
  /** False: accounts sign up and sign in with an e-mail code only. */
  password: boolean
}

export type SignUpFieldType =
  | 'text'
  | 'email'
  | 'phone'
  | 'date'
  | 'select'
  | 'textarea'
  | 'username'

/**
 * One field of the sign-up form. `key` is `firstName`, `lastName`,
 * `username`, or the key of an extra field the business added. `label` is in
 * the visitor's language.
 */
export interface SignUpField {
  key: 'firstName' | 'lastName' | 'username' | (string & {})
  type: SignUpFieldType
  required: boolean
  label: string
  /** The choices of a `select` field. */
  options?: string[]
  /** `pattern` is matched against the whole value, as in an HTML `pattern`. */
  validation?: { minLength?: number; maxLength?: number; pattern?: string }
}

/** The portal's sign-up form: its profile and every field it asks for. */
export interface SignUpForm {
  profile: SignUpProfile
  fields: SignUpField[]
}

/**
 * The answer to `verifyCode()`. With `needsProfile`, the code was right and
 * the address is new, but the sign-up needs more: ask for `fields` and send
 * them with `completeSignUp()` before `expiresAt` (about ten minutes). The
 * visitor is not signed in until then.
 */
export type VerifyCodeResult =
  | { signedIn: boolean; needsProfile?: false }
  | { signedIn: false; needsProfile: true; fields: SignUpField[]; expiresAt: string }

/** What `usernameAvailable()` answers. `reason` says why a name cannot be used. */
export interface UsernameAvailability {
  available: boolean
  reason?: 'taken' | UsernameProblem
}

/**
 * The answer to `signOut()`. `portalSignedOut` is true when the visitor was
 * also signed out of the site's customer account. `signedOut: false` with
 * `reason: 'portal_session'` means the visitor is still signed in through the
 * site's customer account and the platform could not end it from the app:
 * tell them they are still signed in to their account on this site.
 */
export interface SignOutResult {
  portalSignedOut: boolean
  signedOut?: false
  reason?: 'portal_session'
}

/**
 * Who is signed in on this app, as far as the browser may know.
 *
 * `access` is false for a signed-in visitor the business has not given this
 * app to (no access rule admits them, or their e-mail is not verified). The
 * app is still served to them, but its server sees no identity, so treat them
 * as a visitor who cannot use the signed-in features. The platform does not
 * tell such an app who they are: `email` and `name` are absent then (older
 * platforms still sent them).
 */
export type SignedInState =
  | { signedIn: false; needsProfile?: false }
  /**
   * Not signed in yet: the e-mail link proved a new address and the sign-up
   * waits for its fields. Ask for `options().signUpForm.fields`
   * (`signUpSheet()`) and call `completeSignUp()`.
   */
  | { signedIn: false; needsProfile: true }
  | {
      signedIn: true
      access: true
      email: string
      name: string | null
      /** The visitor's username on this account, or null when they have none. */
      username: string | null
    }
  | { signedIn: true; access: false; email?: string; name?: string | null }

/**
 * The visitor's language, such as `tr` or `en`, for the labels of the
 * sign-up fields. Without it the browser's `Accept-Language` decides.
 */
export interface LocaleOptions {
  locale?: string
}

export interface SendCodeOptions {
  /** The language of the e-mail, such as `tr` or `en`. Defaults to the account's. */
  locale?: string
  /**
   * Where the e-mailed link brings the visitor back to: a path inside this
   * app that starts with one `/` (relative to `base`), a hash route included,
   * at most 2000 characters, with no backslash, control character or `.`/`..`
   * segment before the query or hash. Defaults to the page they are on (`/`
   * when that is too long). Throws `TypeError` for anything else.
   */
  returnTo?: string
}

export interface WaitForSignInOptions {
  /** Stops waiting; the promise rejects with the signal's reason. */
  signal?: AbortSignal
  /** How often to ask, in milliseconds. Defaults to 3000. */
  intervalMs?: number
  /**
   * How long to wait in all, in milliseconds. Defaults to 15 minutes, about
   * as long as the link lasts. The promise resolves `{ signedIn: false }` then.
   */
  timeoutMs?: number
}

export interface SignInUrlOptions {
  /**
   * Where the visitor comes back to: a path inside this app that starts with
   * one `/` (relative to `base` when the app is served under one). Defaults to
   * the page they are on.
   */
  returnTo?: string
  /** Start with this provider instead of showing the choices. */
  provider?: 'google'
}

export interface BrowserAuthOptions {
  /**
   * The address the app is served under, when that is not the root of its
   * host: `/_apps/<slug>` on a site. Defaults to `detectAppBase()`, read on
   * each call. Pass `''` to always use the root.
   */
  base?: string
  /** A replacement for the global `fetch`, for tests. */
  fetch?: typeof globalThis.fetch
}

/** A sign-in route answered with a status the helper does not expect. */
export class BrowserAuthError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'BrowserAuthError'
    this.status = status
  }
}

/**
 * Too many requests (429 `rate_limited`), from `usernameAvailable()`. Wait
 * `retryAfterSeconds` before asking again.
 */
export class RateLimitedError extends BrowserAuthError {
  readonly retryAfterSeconds: number

  constructor(retryAfterSeconds: number) {
    super(429, `Too many requests; try again in ${retryAfterSeconds} seconds`)
    this.name = 'RateLimitedError'
    this.retryAfterSeconds = retryAfterSeconds
  }
}

/**
 * A refused sign-up or username change. `code` is `invalid_field` (see
 * `field` and `reason`), `username_taken`, or `pending_expired` (the
 * ten minutes after the code ran out: start again with a new code).
 */
export class SignUpError extends BrowserAuthError {
  readonly code: 'invalid_field' | 'username_taken' | 'pending_expired'
  /** The field that was refused, for `invalid_field`. */
  readonly field?: string
  /** Why it was refused, for `invalid_field`, such as `required` or `length`. */
  readonly reason?: string

  constructor(
    status: number,
    code: SignUpError['code'],
    details: { field?: string; reason?: string } = {},
  ) {
    super(status, `The sign-up was refused: ${code}`)
    this.name = 'SignUpError'
    this.code = code
    if (details.field !== undefined) this.field = details.field
    if (details.reason !== undefined) this.reason = details.reason
  }
}

export interface BrowserAuth {
  /** What the account offers. Ask before drawing the form. */
  options: (options?: LocaleOptions) => Promise<SignInOptions>
  /**
   * Sends the sign-in e-mail to the address: a six-digit code, a sign-in link
   * or both (`options().emailDelivery`). The link brings the visitor back to
   * `returnTo`. Resolves the same way whether or not anything was sent, so it
   * cannot be used to find out who has an account.
   */
  sendCode: (email: string, options?: SendCodeOptions) => Promise<void>
  /**
   * Waits until the visitor has opened the e-mailed link in this browser, in
   * this tab or another, and resolves with `me()`'s answer: signed in, or
   * `needsProfile` for a new address whose sign-up asks for more. Asks every
   * `intervalMs`, and at once when the tab comes back into view. A failed
   * check is tried again on the next round.
   */
  waitForSignIn: (options?: WaitForSignInOptions) => Promise<SignedInState>
  /**
   * Signs the visitor in with the code from the e-mail. `signedIn` is false
   * for a wrong, used or expired code, and for anything that is not six digits
   * (no request is made for that). For a new address whose sign-up asks for
   * more (a username, say), the answer has `needsProfile: true` and the fields
   * to ask for: show them (`signUpSheet()`) and call `completeSignUp()`.
   */
  verifyCode: (email: string, code: string, options?: LocaleOptions) => Promise<VerifyCodeResult>
  /**
   * Finishes a sign-up that `verifyCode()` answered with `needsProfile`:
   * creates the account with these values (by field `key`) and signs the
   * visitor in. Throws `SignUpError` for a refused value, a taken username or
   * a sign-up that waited too long.
   */
  completeSignUp: (fields: Record<string, string>) => Promise<{ signedIn: true }>
  /**
   * Whether a username can be taken on this account. A name that breaks the
   * rule (`validateUsername()`) is answered without a request. Throws
   * `RateLimitedError` when asked too often.
   */
  usernameAvailable: (username: string) => Promise<UsernameAvailability>
  /**
   * Changes the signed-in visitor's username; the old one is free again at
   * once. Resolves to the name as stored. Throws `SignUpError`
   * (`invalid_field` or `username_taken`), or `BrowserAuthError` with status
   * 401 when nobody is signed in.
   */
  changeUsername: (username: string) => Promise<{ username: string }>
  /** Who is signed in. For display only: the server decides with `identity()`. */
  me: () => Promise<SignedInState>
  /**
   * Signs the visitor out of this app. Under a site's `/_apps/<slug>` address
   * a visitor known to the app only through the site's customer account is
   * signed out of that account too; `portalSignedOut` is true then. Platforms
   * that do not do this answer false. Throws `BrowserAuthError` (status 503)
   * when the site's customer account could not be reached; the app's own
   * session is ended anyway, so offer to try again.
   */
  signOut: () => Promise<SignOutResult>
  /**
   * The address of the full sign-in page (password, Google, registration).
   * Navigate to it; the visitor comes back to `returnTo` signed in.
   */
  signInUrl: (options?: SignInUrlOptions) => string
}

export {
  foldUsername,
  RESERVED_USERNAMES,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  type UsernameCheck,
  type UsernameProblem,
  validateUsername,
} from './username.js'

const PREFIX = '/_marcapony'
const CODE = /^\d{6}$/
const MOUNT = /^\/_apps\/[a-z0-9]+(?:-[a-z0-9]+)*(?=\/|$)/

/**
 * The site address the page is served under: `/_apps/<slug>` when the page is
 * on a site's app mount, `''` on the app's own hostname and where there is no
 * `location` (on a server).
 */
export function detectAppBase(): string {
  if (typeof location === 'undefined') return ''
  return MOUNT.exec(location.pathname)?.[0] ?? ''
}

const FIELD_TYPES: readonly SignUpFieldType[] = [
  'text',
  'email',
  'phone',
  'date',
  'select',
  'textarea',
  'username',
]
const LEVELS = ['off', 'optional', 'required'] as const

function isAvailabilityReason(value: unknown): value is UsernameAvailability['reason'] {
  return value === 'taken' || value === 'length' || value === 'characters' || value === 'reserved'
}

function readLevel(value: unknown): SignUpProfile['name'] {
  return LEVELS.includes(value as SignUpProfile['name']) ? (value as SignUpProfile['name']) : 'off'
}

/** The fields of an answer, without the ones the helper does not understand. */
function readFields(value: unknown): SignUpField[] {
  if (!Array.isArray(value)) return []
  const fields: SignUpField[] = []
  for (const item of value as Record<string, unknown>[]) {
    if (!item || typeof item !== 'object') continue
    const { key, type, label } = item
    if (typeof key !== 'string' || key === '') continue
    if (!FIELD_TYPES.includes(type as SignUpFieldType)) continue
    const field: SignUpField = {
      key,
      type: type as SignUpFieldType,
      required: item.required === true,
      label: typeof label === 'string' && label !== '' ? label : key,
    }
    if (Array.isArray(item.options)) {
      field.options = item.options.filter((o): o is string => typeof o === 'string')
    }
    const rules = item.validation as Record<string, unknown> | null | undefined
    if (rules && typeof rules === 'object') {
      const validation: NonNullable<SignUpField['validation']> = {}
      if (typeof rules.minLength === 'number') validation.minLength = rules.minLength
      if (typeof rules.maxLength === 'number') validation.maxLength = rules.maxLength
      if (typeof rules.pattern === 'string' && rules.pattern !== '') {
        validation.pattern = rules.pattern
      }
      if (Object.keys(validation).length > 0) field.validation = validation
    }
    fields.push(field)
  }
  return fields
}

function readSignUpForm(value: unknown): SignUpForm | null {
  if (!value || typeof value !== 'object') return null
  const { profile, fields } = value as { profile?: unknown; fields?: unknown }
  if (!profile || typeof profile !== 'object') return null
  const p = profile as Record<string, unknown>
  return {
    profile: {
      name: readLevel(p.name),
      username: readLevel(p.username),
      password: p.password === true,
    },
    fields: readFields(fields),
  }
}

function readEmailDelivery(value: unknown): EmailDelivery {
  return value === 'code' || value === 'link' ? value : 'both'
}

function isReturnPath(value: string): boolean {
  return value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')
}

const LINK_RETURN_MAX = 2000
/** A `.` or `..` segment, plain or percent-encoded, which the browser resolves away. */
const DOT_SEGMENT = /(^|\/)(\.|%2e){1,2}(\/|$)/i

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 32 || code === 127) return true
  }
  return false
}

/** What the platform keeps as the e-mailed link's return path; it drops anything else. */
function isLinkReturnPath(value: string): boolean {
  if (!isReturnPath(value) || value.length > LINK_RETURN_MAX || hasControlCharacter(value)) {
    return false
  }
  const pathEnd = value.search(/[?#]/)
  return !DOT_SEGMENT.test(pathEnd === -1 ? value : value.slice(0, pathEnd))
}

/**
 * The page the visitor is on, as a path inside the app (without `base`), with
 * its hash when asked for (an e-mailed link lands on the hash route too).
 */
function currentPath(base: string, options?: { hash?: boolean }): string {
  if (typeof location === 'undefined') return '/'
  const { pathname, search, hash } = location
  const inside =
    base && (pathname === base || pathname.startsWith(`${base}/`))
      ? pathname.slice(base.length) || '/'
      : pathname
  return `${inside}${search}${options?.hash ? hash : ''}`
}

/** The helpers for an app served under `base`. Most apps use the ready-made `auth`. */
export function createBrowserAuth(config: BrowserAuthOptions = {}): BrowserAuth {
  const fixed = config.base === undefined ? undefined : config.base.replace(/\/+$/, '')
  // Without an explicit base the page's address decides, at call time, so the
  // module can be imported where there is no `location`.
  const resolveBase = (): string => fixed ?? detectAppBase()

  async function call(method: 'GET' | 'POST', route: string, body?: unknown): Promise<Response> {
    const fetchImpl = config.fetch ?? globalThis.fetch
    return fetchImpl(`${resolveBase()}${PREFIX}/auth/${route}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers:
        method === 'POST'
          ? { Accept: 'application/json', 'Content-Type': 'application/json' }
          : { Accept: 'application/json' },
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    })
  }

  function refuse(response: Response, route: string): never {
    throw new BrowserAuthError(
      response.status,
      `The sign-in route ${route} answered with status ${response.status}`,
    )
  }

  async function refuseSignUp(response: Response, route: string): Promise<never> {
    const body = (await response.json().catch(() => ({}))) as {
      error?: unknown
      field?: unknown
      reason?: unknown
    }
    if (response.status === 400 && body.error === 'invalid_field') {
      throw new SignUpError(400, 'invalid_field', {
        ...(typeof body.field === 'string' ? { field: body.field } : {}),
        ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
      })
    }
    if (response.status === 409 && body.error === 'username_taken') {
      throw new SignUpError(409, 'username_taken', { field: 'username' })
    }
    if (response.status === 410 && body.error === 'pending_expired') {
      throw new SignUpError(410, 'pending_expired')
    }
    refuse(response, route)
  }

  const helpers: BrowserAuth = {
    options: async (request) => {
      const query = request?.locale
        ? `?${new URLSearchParams({ locale: request.locale }).toString()}`
        : ''
      const response = await call('GET', `options${query}`)
      if (!response.ok) refuse(response, 'options')
      const body = (await response.json()) as Partial<Record<keyof SignInOptions, unknown>>
      const options: SignInOptions = {
        emailCode: body.emailCode === true,
        emailDelivery: readEmailDelivery(body.emailDelivery),
        signUp: body.signUp === 'app' || body.signUp === 'hosted' ? body.signUp : 'closed',
        google: body.google === true,
        signUpForm: null,
      }
      if (typeof body.signUpUrl === 'string' && /^https?:\/\//i.test(body.signUpUrl)) {
        options.signUpUrl = body.signUpUrl
      }
      options.signUpForm = readSignUpForm(body.signUpForm)
      return options
    },

    sendCode: async (email, options) => {
      let returnTo = options?.returnTo
      if (returnTo === undefined) {
        const here = currentPath(resolveBase(), { hash: true })
        returnTo = isLinkReturnPath(here) ? here : '/'
      } else if (!isLinkReturnPath(returnTo)) {
        throw new TypeError(
          'returnTo must be a path on this app that starts with one "/", without dot segments, at most 2000 characters',
        )
      }
      const response = await call('POST', 'email-code/send', {
        email,
        ...(options?.locale ? { locale: options.locale } : {}),
        returnTo,
      })
      if (!response.ok) refuse(response, 'email-code/send')
    },

    waitForSignIn: (options) => waitForSignIn(() => helpers.me(), options),

    verifyCode: async (email, code, options) => {
      const digits = code.trim()
      if (!CODE.test(digits)) return { signedIn: false }
      const response = await call('POST', 'email-code/verify', {
        email,
        code: digits,
        ...(options?.locale ? { locale: options.locale } : {}),
      })
      if (response.status === 401) return { signedIn: false }
      if (!response.ok) refuse(response, 'email-code/verify')
      const body = (await response.json()) as {
        signedIn?: unknown
        needsProfile?: unknown
        fields?: unknown
        expiresAt?: unknown
      }
      if (body.needsProfile === true) {
        return {
          signedIn: false,
          needsProfile: true,
          fields: readFields(body.fields),
          expiresAt: typeof body.expiresAt === 'string' ? body.expiresAt : '',
        }
      }
      return { signedIn: body.signedIn === true }
    },

    completeSignUp: async (fields) => {
      const response = await call('POST', 'sign-up/complete', { fields })
      if (!response.ok) await refuseSignUp(response, 'sign-up/complete')
      return { signedIn: true }
    },

    usernameAvailable: async (username) => {
      const check = validateUsername(username)
      if (!check.ok) return { available: false, reason: check.reason }
      const response = await call(
        'GET',
        `username-available?${new URLSearchParams({ u: check.value }).toString()}`,
      )
      if (response.status === 429) {
        const seconds = Number(response.headers.get('Retry-After'))
        throw new RateLimitedError(Number.isFinite(seconds) && seconds > 0 ? seconds : 60)
      }
      if (!response.ok) refuse(response, 'username-available')
      const body = (await response.json()) as { available?: unknown; reason?: unknown }
      if (body.available === true) return { available: true }
      return {
        available: false,
        ...(isAvailabilityReason(body.reason) ? { reason: body.reason } : {}),
      }
    },

    changeUsername: async (username) => {
      const response = await call('POST', 'profile/username', { username })
      if (!response.ok) await refuseSignUp(response, 'profile/username')
      const body = (await response.json().catch(() => ({}))) as { username?: unknown }
      if (typeof body.username === 'string') return { username: body.username }
      const check = validateUsername(username)
      return { username: check.ok ? check.value : username.trim() }
    },

    me: async () => {
      const response = await call('GET', 'me')
      if (!response.ok) refuse(response, 'me')
      const body = (await response.json()) as {
        signedIn?: unknown
        email?: unknown
        name?: unknown
        username?: unknown
        access?: unknown
        needsProfile?: unknown
      }
      if (body.signedIn !== true) {
        return body.needsProfile === true
          ? { signedIn: false, needsProfile: true }
          : { signedIn: false }
      }
      const name = typeof body.name === 'string' ? body.name : null
      // A visitor without access is still signed in (the app offers sign-out),
      // but the platform leaves out who they are.
      if (body.access === false) {
        return {
          signedIn: true,
          access: false,
          ...(typeof body.email === 'string' ? { email: body.email, name } : {}),
        }
      }
      // Only an explicit refusal is false, so an answer without the field
      // reads as before.
      if (typeof body.email !== 'string') return { signedIn: false }
      const username = typeof body.username === 'string' ? body.username : null
      return { signedIn: true, access: true, email: body.email, name, username }
    },

    signOut: async () => {
      const response = await call('POST', 'sign-out')
      if (!response.ok) refuse(response, 'sign-out')
      if (response.status !== 200) return { portalSignedOut: false }
      const body = (await response.json().catch(() => ({}))) as {
        portalSignedOut?: unknown
        signedOut?: unknown
        reason?: unknown
      }
      if (body.signedOut === false && body.reason === 'portal_session') {
        return { portalSignedOut: false, signedOut: false, reason: 'portal_session' }
      }
      return { portalSignedOut: body.portalSignedOut === true }
    },

    signInUrl: (options) => {
      const base = resolveBase()
      const returnTo = options?.returnTo ?? currentPath(base)
      if (!isReturnPath(returnTo)) {
        throw new TypeError('returnTo must be a path on this app that starts with one "/"')
      }
      const query = new URLSearchParams({ return: returnTo })
      if (options?.provider) query.set('provider', options.provider)
      return `${base}${PREFIX}/sign-in?${query.toString()}`
    },
  }
  return helpers
}

const WAIT_INTERVAL_MS = 3000
const WAIT_TIMEOUT_MS = 15 * 60 * 1000

function waitForSignIn(
  me: () => Promise<SignedInState>,
  options: WaitForSignInOptions = {},
): Promise<SignedInState> {
  const { signal } = options
  const intervalMs = Math.max(500, options.intervalMs ?? WAIT_INTERVAL_MS)
  const deadline = Date.now() + (options.timeoutMs ?? WAIT_TIMEOUT_MS)
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let checking = false
    let done = false
    const finish = (settle: () => void) => {
      if (done) return
      done = true
      if (timer !== undefined) clearTimeout(timer)
      clearTimeout(deadlineTimer)
      signal?.removeEventListener('abort', onAbort)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisible)
      }
      settle()
    }
    const onAbort = () => finish(() => reject(signal?.reason))
    // Holds even when a check hangs (a stalled connection has no timeout).
    const deadlineTimer = setTimeout(
      () => finish(() => resolve({ signedIn: false })),
      Math.max(0, deadline - Date.now()),
    )
    const check = async () => {
      if (done || checking) return
      checking = true
      if (timer !== undefined) clearTimeout(timer)
      try {
        const state = await me()
        if (state.signedIn || ('needsProfile' in state && state.needsProfile)) {
          finish(() => resolve(state))
          return
        }
      } catch {
        // A failed check is tried again on the next round.
      } finally {
        checking = false
      }
      if (done) return
      if (Date.now() >= deadline) {
        finish(() => resolve({ signedIn: false }))
        return
      }
      timer = setTimeout(check, Math.min(intervalMs, Math.max(0, deadline - Date.now())))
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check()
    }
    signal?.addEventListener('abort', onAbort)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisible)
    }
    timer = setTimeout(check, intervalMs)
  })
}

/**
 * The ready-made helpers. They work on the app's own hostname and under a
 * site's `/_apps/<slug>` address alike: the address is read on each call.
 */
export const auth: BrowserAuth = createBrowserAuth()

export {
  checkSignUpField,
  type SignUpFieldProblem,
  type SignUpSheetMessages,
  type SignUpSheetOptions,
  type SignUpSheetResult,
  signUpSheet,
} from './sign-up-sheet.js'
