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

/** What the account offers to a visitor who is not signed in. */
export interface SignInOptions {
  /** Whether a code can be sent to an e-mail address from inside the app. */
  emailCode: boolean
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
  | { signedIn: false }
  | { signedIn: true; access: true; email: string; name: string | null }
  | { signedIn: true; access: false; email?: string; name?: string | null }

export interface SendCodeOptions {
  /** The language of the e-mail, such as `tr` or `en`. Defaults to the account's. */
  locale?: string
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

export interface BrowserAuth {
  /** What the account offers. Ask before drawing the form. */
  options: () => Promise<SignInOptions>
  /**
   * Sends a six-digit code and a sign-in link to the address. Resolves the
   * same way whether or not anything was sent, so it cannot be used to find
   * out who has an account.
   */
  sendCode: (email: string, options?: SendCodeOptions) => Promise<void>
  /**
   * Signs the visitor in with the code from the e-mail. `signedIn` is false
   * for a wrong, used or expired code, and for anything that is not six digits
   * (no request is made for that).
   */
  verifyCode: (email: string, code: string) => Promise<{ signedIn: boolean }>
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

function isReturnPath(value: string): boolean {
  return value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')
}

/** The page the visitor is on, as a path inside the app (without `base`). */
function currentPath(base: string): string {
  if (typeof location === 'undefined') return '/'
  const { pathname, search } = location
  const inside =
    base && (pathname === base || pathname.startsWith(`${base}/`))
      ? pathname.slice(base.length) || '/'
      : pathname
  return `${inside}${search}`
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

  return {
    options: async () => {
      const response = await call('GET', 'options')
      if (!response.ok) refuse(response, 'options')
      const body = (await response.json()) as Partial<Record<keyof SignInOptions, unknown>>
      const options: SignInOptions = {
        emailCode: body.emailCode === true,
        signUp: body.signUp === 'app' || body.signUp === 'hosted' ? body.signUp : 'closed',
        google: body.google === true,
      }
      if (typeof body.signUpUrl === 'string' && /^https?:\/\//i.test(body.signUpUrl)) {
        options.signUpUrl = body.signUpUrl
      }
      return options
    },

    sendCode: async (email, options) => {
      const response = await call('POST', 'email-code/send', {
        email,
        ...(options?.locale ? { locale: options.locale } : {}),
      })
      if (!response.ok) refuse(response, 'email-code/send')
    },

    verifyCode: async (email, code) => {
      const digits = code.trim()
      if (!CODE.test(digits)) return { signedIn: false }
      const response = await call('POST', 'email-code/verify', { email, code: digits })
      if (response.status === 401) return { signedIn: false }
      if (!response.ok) refuse(response, 'email-code/verify')
      const body = (await response.json()) as { signedIn?: unknown }
      return { signedIn: body.signedIn === true }
    },

    me: async () => {
      const response = await call('GET', 'me')
      if (!response.ok) refuse(response, 'me')
      const body = (await response.json()) as {
        signedIn?: unknown
        email?: unknown
        name?: unknown
        access?: unknown
      }
      if (body.signedIn !== true) return { signedIn: false }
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
      return { signedIn: true, access: true, email: body.email, name }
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
}

/**
 * The ready-made helpers. They work on the app's own hostname and under a
 * site's `/_apps/<slug>` address alike: the address is read on each call.
 */
export const auth: BrowserAuth = createBrowserAuth()
