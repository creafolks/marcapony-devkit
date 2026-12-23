/**
 * The app's side of the conversation with the page that frames it: the
 * Marcapony dashboard (a team app), the customer portal (a portal app) or a
 * site section. This module lets the app follow the host's theme, set the page
 * title, report and follow its path, know when its frame is on screen, ask for
 * a confirmation, show a toast, open a record, open itself in a new tab, ask
 * the customer to turn on notifications and hand a prompt to Marco. Import
 * from `marcapony-sdk/host`; the server client stays in `marcapony-sdk`. The
 * messages themselves are in `marcapony-sdk/host-protocol`.
 *
 * Outside a frame (the app opened on its own address, or a test) there is no
 * host: every call is a safe no-op and `confirm` falls back to the browser's
 * own dialog. Inside a frame a call reaches the host only when the host says
 * it can do it (`capabilities()`); a framed page may not open the browser's
 * dialog, so `confirm` resolves false where the host cannot ask.
 *
 * The greeting `mp:ready { bridge: 2 }` asks a version 2 host for `mp:init`,
 * which names the surface and what the host can do. An older host answers
 * with `mp:init` version 1 (the dashboard) or only a theme (the portal); the
 * SDK then keeps the version 1 behaviour.
 *
 * Only messages from the parent window are read. Beyond the theme, a message
 * from the dashboard counts only when it comes from one of the dashboard's own
 * origins, and every message the app sends goes to the origin of the page that
 * answered, never to `*`.
 */

import {
  appPathProblem,
  BRIDGE_VERSION,
  type Capability,
  isCapability,
  isNotificationCategoryId,
  isSafeAppPath,
  LIMITS,
  MESSAGE_TYPES,
  NOTIFICATION_RESULTS,
  type NotificationPermissionResult,
  OPEN_TAB_RESULTS,
  OPEN_TARGET_KINDS,
  type OpenTabResult,
  type OpenTargetKind,
  THEME_COLORS,
  THEME_FONT_STACK,
  THEME_RADIUS,
  THEME_RGB,
  TOAST_LEVELS,
  type ToastLevel,
} from './host-protocol.js'

export type {
  Capability,
  NotificationPermissionResult,
  OpenTabResult,
  ToastLevel,
} from './host-protocol.js'

/** The dashboard's own origins; a frame claiming to be the dashboard must come from one of them. */
export const DASHBOARD_ORIGINS: readonly string[] = [
  'https://app.marcapony.com',
  'https://staging-app.marcapony.com',
  'http://localhost:3000',
]

export type HostSurface = 'dashboard' | 'portal' | 'site' | 'standalone'
export type HostTheme = 'light' | 'dark'
export type HostLocale = 'tr' | 'en'

export interface ConfirmOptions {
  /** At most 80 characters. */
  title: string
  /** At most 400 characters. */
  body: string
  /** At most 30 characters. */
  confirmLabel?: string
  /** Draws the confirm action as destructive. */
  destructive?: boolean
}

/** A record the dashboard can open on its own page. */
export interface OpenTarget {
  kind: OpenTargetKind
  id: string
}

/** The part of the screen the frame gets, from a host that lists `viewport`. */
export interface HostViewport {
  /** The visual viewport's height in CSS pixels, without the browser's toolbars. */
  height: number
  /** Whether an on-screen keyboard takes part of the screen. */
  keyboard: boolean
}

export interface RequestNotificationsOptions {
  /** A category the app declares under `notifications.categories` in marcapony.json. */
  category: string
  /**
   * The portal's notification page for this app and category, opened in a new
   * tab when the host cannot ask itself (an `https` address). Without it the
   * call only answers `'unsupported'` there.
   */
  optInUrl?: string
}

export interface Host {
  /** Where the app is shown. `standalone` until a frame answers, and for good when there is none. */
  readonly surface: HostSurface
  /** The person's light or dark choice in the host. `light` when there is no host. */
  readonly theme: HostTheme
  /** The language of the host. The browser's language when there is no host. */
  readonly locale: HostLocale
  /** The bridge version the host speaks: 0 until it answers (and without a host), then 1 or 2. */
  readonly bridgeVersion: number
  /**
   * Whether the app is on screen: false while the host keeps its frame hidden
   * (the portal keeps recently used apps loaded) or the browser tab is hidden.
   */
  readonly visible: boolean
  /** The last viewport a host sent, or null. */
  readonly viewport: HostViewport | null
  /** Runs when the surface, theme or locale changes. Returns a function that stops listening. */
  onChange: (callback: (host: Host) => void) => () => void
  /**
   * Runs with the new value when `visible` changes. Release the camera or
   * pause media on false; measure again and refresh (a payment opened with
   * `openExternal`, say) on true. Returns a function that stops listening.
   */
  onVisibility: (callback: (visible: boolean) => void) => () => void
  /** What the host can do for the app. Empty without a host. */
  capabilities: () => readonly Capability[]
  /** Sets the title the host shows for the app (at most 120 characters). */
  setTitle: (title: string) => void
  /**
   * Tells the host the app is now at this path (for example `/orders?tab=open`),
   * so the host's own address follows it and a reload or a shared link opens
   * the same page. Throws a `TypeError` for a path that fails the path rule of
   * `marcapony-sdk/host-protocol`. Never include secrets: the host shows the
   * path in its address bar.
   */
  reportLocation: (path: string) => void
  /**
   * Reports the app's path (pathname and query, never the fragment) now and
   * after every `pushState`, `replaceState` and back or forward move. Returns
   * a function that stops it.
   */
  trackLocation: () => () => void
  /**
   * The version 1 name of `reportLocation`. It does not throw: a path that
   * fails the rule is logged with `console.error` and not sent.
   */
  navigate: (path: string) => void
  /**
   * Runs when the host asks the app to move to a path of its own (a link in
   * the host's menu, the host's back button), so the app navigates without a
   * reload. Navigate with your router and let `trackLocation()` report it.
   * Returns a function that stops listening.
   */
  onGo: (callback: (path: string) => void) => () => void
  toast: (level: ToastLevel, message: string) => void
  /**
   * Asks in the host's own dialog. Resolves false when the person cancels,
   * and at once when the host cannot ask (draw your own dialog there).
   */
  confirm: (options: ConfirmOptions) => Promise<boolean>
  /** Opens a record on its page in the dashboard. */
  open: (target: OpenTarget) => void
  /**
   * Opens this path of the app (the current one by default) in a new browser
   * tab, where the app runs on its own: for a flow a frame cannot do (the
   * camera where the browser refuses it in a frame, say). Call it from a
   * click. The host opens the tab; `'blocked'` means the browser stopped it
   * and the host shows its own button for it, `'unsupported'` that this host
   * cannot (or there is none). Rejects with a `TypeError` for a path that
   * fails the path rule.
   */
  openInNewTab: (path?: string) => Promise<OpenTabResult>
  /**
   * Opens an `https` page outside the app in a new tab, such as a payment
   * link: always a tab of its own, never the app's frame. Call it from a
   * click. The new tab has no link back to the app, so learn the outcome from
   * your server when the app is visible again (`onVisibility`). Throws a
   * `TypeError` for an address that is not `https`.
   */
  openExternal: (url: string) => void
  /**
   * Asks the customer to turn on notifications of one of the app's
   * categories. The host shows its own card and asks the browser; a framed
   * app can never ask the browser itself. Resolves `'granted'`, `'denied'`,
   * `'unsupported'` (no push in this browser, or a host that cannot ask) or
   * `'needs_install'` (on an iPhone or iPad the portal must be added to the
   * Home Screen first). Call it from a click. Rejects with a `TypeError` for
   * a category id that is not valid.
   */
  requestNotifications: (
    options: RequestNotificationsOptions,
  ) => Promise<NotificationPermissionResult>
  /**
   * Runs when the host sends a new viewport (a host that lists `viewport`):
   * use it for a bar fixed to the bottom. Returns a function that stops
   * listening.
   */
  onViewport: (callback: (viewport: HostViewport) => void) => () => void
  /** Puts a prompt into Marco's message box; the person still sends it. Dashboard only. */
  askMarco: (prompt: string) => void
  /**
   * Tells the host whether the app has an identity. `false` makes the host
   * offer to open the app in its own tab. Dashboard only.
   */
  reportIdentity: (signedIn: boolean) => void
  /** Tells the host the app failed to start or lost its footing. Dashboard only. */
  reportError: (message: string) => void
  /**
   * Writes the host's theme onto CSS variables (`--background: 255 255 255`,
   * the `r g b` form the Marcapony UI kit reads) and toggles the `dark` class
   * on the element, the page's root by default. The element then follows
   * every later change. Does nothing until a host has sent a theme.
   */
  applyTheme: (element?: HTMLElement) => void
}

export interface ConnectHostOptions {
  /** The window the app runs in; the global one by default. For tests. */
  window?: Window
}

const TOAST_LIMIT = 5
const TOAST_WINDOW_MS = 10_000
const QUEUE_LIMIT = 20
/** How long a call made before the host spoke waits for it. */
const SETTLE_WAIT_MS = 5_000
/** After a bare theme, how long the SDK waits for a version 2 host's `mp:init`. */
const INIT_WAIT_MS = 1_500
/** How long `openInNewTab` waits for the host's answer. */
const OPEN_TAB_WAIT_MS = 10_000
/** How long `requestNotifications` waits for the person and the browser. */
const NOTIFICATIONS_WAIT_MS = 10 * 60_000

/** The capabilities of a version 1 dashboard, which predates the handshake. */
const DASHBOARD_V1_CAPABILITIES: readonly Capability[] = ['toast', 'confirm', 'open']

interface ThemeState {
  appearance: HostTheme
  /** CSS variable name to its `r g b` value. */
  variables: Map<string, string>
}

/**
 * Who can receive a message: `base` every host (title, location), a
 * capability only a host that lists it, `dashboard` only the dashboard.
 */
type Audience = 'base' | 'dashboard' | Capability

interface Outgoing {
  message: Record<string, unknown>
  audience: Audience
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function triplet(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const match = THEME_RGB.exec(value)
  if (!match) return null
  const channels = [match[1], match[2], match[3]].map(Number)
  return channels.every((n) => n <= 255) ? channels.join(' ') : null
}

function readTheme(raw: unknown): ThemeState | null {
  if (raw === 'light' || raw === 'dark') return { appearance: raw, variables: new Map() }
  const theme = asRecord(raw)
  if (!theme) return null
  const variables = new Map<string, string>()
  const colors = asRecord(theme.colors) ?? {}
  for (const [key, variable] of THEME_COLORS) {
    const value = triplet(colors[key])
    if (value) variables.set(variable, value)
  }
  if (typeof theme.radius === 'string' && THEME_RADIUS.test(theme.radius)) {
    variables.set('--radius', theme.radius)
  }
  if (typeof theme.fontFamily === 'string' && THEME_FONT_STACK.test(theme.fontFamily)) {
    variables.set('--font-sans', theme.fontFamily)
  }
  return { appearance: theme.appearance === 'dark' ? 'dark' : 'light', variables }
}

function readLocale(value: unknown): HostLocale | null {
  if (typeof value !== 'string') return null
  const language = value.toLowerCase().split('-')[0]
  return language === 'tr' || language === 'en' ? language : null
}

function browserLocale(win: Window): HostLocale {
  const language = win.navigator?.language ?? ''
  return language.toLowerCase().startsWith('tr') ? 'tr' : 'en'
}

function originOf(url: string): string | null {
  try {
    const origin = new URL(url).origin
    return origin === 'null' ? null : origin
  } catch {
    return null
  }
}

/** The address when it is an `https` URL, else null. */
function httpsHref(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' ? parsed.href : null
  } catch {
    return null
  }
}

function requestId(prefix: string, seq: number): string {
  return `${prefix}${seq}-${Math.random().toString(36).slice(2, 10)}`
}

/** Where the framing page most likely lives, before it has said anything. */
function guessParentOrigins(win: Window): string[] {
  const location: { ancestorOrigins?: ArrayLike<string> } | undefined = win.location
  const fromAncestors = location?.ancestorOrigins?.[0]
  if (fromAncestors && fromAncestors !== 'null') return [fromAncestors]
  const fromReferrer = win.document?.referrer ? originOf(win.document.referrer) : null
  // After a full page load inside the frame the referrer is the app itself,
  // which says nothing about the parent (Firefox has no ancestorOrigins).
  if (fromReferrer && fromReferrer !== originOf(win.location?.href ?? '')) return [fromReferrer]
  return [...DASHBOARD_ORIGINS]
}

const hosts = new WeakMap<Window, Host>()

export function connectHost(options: ConnectHostOptions = {}): Host {
  const win = options.window ?? window
  const existing = hosts.get(win)
  if (existing) return existing

  const framed = win.parent != null && win.parent !== win
  let surface: HostSurface = 'standalone'
  let theme: HostTheme = 'light'
  let locale: HostLocale = browserLocale(win)
  let themeState: ThemeState | null = null
  let pinnedOrigin: string | null = null
  let bridgeVersion = 0
  let capabilities: readonly Capability[] = Object.freeze([])
  // Pinned by a bare theme: a version 2 host may still send mp:init.
  let awaitingInit = false
  let initTimer: ReturnType<typeof setTimeout> | null = null
  let hostVisible = true
  let viewport: HostViewport | null = null
  const listeners = new Set<(host: Host) => void>()
  const visibilityListeners = new Set<(visible: boolean) => void>()
  const goListeners = new Set<(path: string) => void>()
  const viewportListeners = new Set<(viewport: HostViewport) => void>()
  const targets = new Set<HTMLElement>()
  const appliedVariables = new WeakMap<HTMLElement, string[]>()
  const pendingConfirms = new Map<string, (ok: boolean) => void>()
  const pendingOpenTabs = new Map<string, (result: OpenTabResult) => void>()
  const pendingNotifications = new Map<string, (result: NotificationPermissionResult) => void>()
  let queue: Outgoing[] = []
  const settleWaiters = new Set<() => void>()
  const toastTimes: number[] = []
  let seq = 0
  let lastVisible = currentVisible()
  let lastReported: string | null = null
  let stopTracking: (() => void) | null = null

  function settled(): boolean {
    return pinnedOrigin !== null && !awaitingInit
  }

  function documentVisible(): boolean {
    return win.document?.visibilityState !== 'hidden'
  }

  function currentVisible(): boolean {
    return hostVisible && documentVisible()
  }

  function paint(element: HTMLElement) {
    if (!themeState) return
    const next = themeState.variables
    // A theme can leave out values the host could not read: drop what the
    // previous one set so the kit's default returns.
    for (const name of appliedVariables.get(element) ?? []) {
      if (!next.has(name)) element.style.removeProperty(name)
    }
    for (const [name, value] of next) element.style.setProperty(name, value)
    appliedVariables.set(element, [...next.keys()])
    const dark = themeState.appearance === 'dark'
    element.classList.toggle('dark', dark)
    element.style.colorScheme = dark ? 'dark' : 'light'
  }

  function paintAll() {
    for (const element of targets) paint(element)
  }

  function reaches(audience: Audience): boolean {
    if (audience === 'base') return true
    if (audience === 'dashboard') return surface === 'dashboard'
    return capabilities.includes(audience)
  }

  function transmit(item: Outgoing) {
    if (!pinnedOrigin || !reaches(item.audience)) return
    let message = item.message
    // A version 1 host knows the location report by its old name.
    if (message.type === MESSAGE_TYPES.location && bridgeVersion < 2) {
      message = { ...message, type: MESSAGE_TYPES.navigate }
    }
    win.parent.postMessage(message, pinnedOrigin)
  }

  /** Whether an item can go now: every host takes the base messages once it is known. */
  function sendable(item: Outgoing): boolean {
    return settled() || (pinnedOrigin !== null && item.audience === 'base')
  }

  function send(message: Record<string, unknown>, audience: Audience = 'base') {
    if (!framed) return
    const item = { message, audience }
    if (sendable(item)) {
      transmit(item)
      return
    }
    // The host has not said what it is yet: keep the call until it does.
    queue.push(item)
    if (queue.length > QUEUE_LIMIT) queue = queue.slice(-QUEUE_LIMIT)
  }

  /** Sends what may go now, in order, and keeps the rest for when the host has said what it can do. */
  function flush() {
    const kept: Outgoing[] = []
    for (const item of queue) {
      if (sendable(item)) transmit(item)
      else kept.push(item)
    }
    queue = kept
  }

  function settle() {
    flush()
    for (const waiter of [...settleWaiters]) waiter()
  }

  /** Runs `ask` once the host has said what it is, or `fallback` when it never does. */
  function whenSettled<T>(ask: () => Promise<T>, fallback: T): Promise<T> {
    if (settled()) return ask()
    return new Promise<T>((resolve) => {
      const waiter = () => {
        settleWaiters.delete(waiter)
        clearTimeout(timer)
        ask().then(resolve)
      }
      const timer = setTimeout(() => {
        settleWaiters.delete(waiter)
        resolve(fallback)
      }, SETTLE_WAIT_MS)
      settleWaiters.add(waiter)
    })
  }

  /** Sends a request with an id and waits for the answer carrying it. */
  function request<T>(
    pending: Map<string, (result: T) => void>,
    message: Record<string, unknown>,
    audience: Capability,
    timeoutMs: number | null,
    timeoutResult: T,
  ): Promise<T> {
    seq += 1
    const id = requestId(audience === 'confirm' ? 'c' : 'r', seq)
    return new Promise<T>((resolve) => {
      const timer =
        timeoutMs === null
          ? null
          : setTimeout(() => {
              if (pending.delete(id)) resolve(timeoutResult)
            }, timeoutMs)
      pending.set(id, (result) => {
        if (timer) clearTimeout(timer)
        resolve(result)
      })
      send({ ...message, id }, audience)
    })
  }

  function answer<T>(pending: Map<string, (result: T) => void>, id: unknown, result: T) {
    if (typeof id !== 'string') return
    const resolve = pending.get(id)
    if (!resolve) return
    pending.delete(id)
    resolve(result)
  }

  function notify() {
    for (const callback of [...listeners]) callback(host)
  }

  function visibilityChanged() {
    const next = currentVisible()
    if (next === lastVisible) return
    lastVisible = next
    for (const callback of [...visibilityListeners]) callback(next)
  }

  function greet(origins: readonly string[]) {
    for (const origin of origins) {
      win.parent.postMessage({ type: MESSAGE_TYPES.ready, bridge: BRIDGE_VERSION }, origin)
    }
  }

  function endInitWait() {
    awaitingInit = false
    if (initTimer) clearTimeout(initTimer)
    initTimer = null
  }

  function onMessage(event: MessageEvent) {
    if (event.source !== win.parent) return
    const message = asRecord(event.data)
    if (!message || typeof message.type !== 'string') return
    if (pinnedOrigin && event.origin !== pinnedOrigin) return

    const before = `${surface}|${theme}|${locale}`
    const wasSettled = settled()
    switch (message.type) {
      case MESSAGE_TYPES.init: {
        const claimed: HostSurface =
          message.surface === 'dashboard' || message.surface === 'panel'
            ? 'dashboard'
            : message.surface === 'site'
              ? 'site'
              : 'portal'
        if (claimed === 'dashboard' && !DASHBOARD_ORIGINS.includes(event.origin)) return
        surface = claimed
        pinnedOrigin = event.origin
        const version =
          typeof message.bridgeVersion === 'number' && Number.isInteger(message.bridgeVersion)
            ? message.bridgeVersion
            : 1
        bridgeVersion = Math.max(1, version)
        if (bridgeVersion >= 2) {
          const listed = Array.isArray(message.capabilities)
            ? message.capabilities.filter(isCapability)
            : []
          capabilities = Object.freeze([...new Set(listed)])
          if (typeof message.visible === 'boolean') hostVisible = message.visible
        } else {
          capabilities = Object.freeze(
            surface === 'dashboard' ? [...DASHBOARD_V1_CAPABILITIES] : [],
          )
        }
        endInitWait()
        const next = readTheme(message.theme)
        if (next) themeState = next
        const nextLocale = readLocale(message.locale)
        if (nextLocale) locale = nextLocale
        break
      }
      case MESSAGE_TYPES.theme: {
        const next = readTheme(message.theme)
        if (!next) return
        themeState = next
        if (!pinnedOrigin) {
          // A version 1 portal only sends the theme, so a theme alone says
          // "portal". A version 2 host answers the greeting with mp:init, so
          // greet it at the origin now known and wait a moment for that.
          pinnedOrigin = event.origin
          if (!DASHBOARD_ORIGINS.includes(event.origin)) surface = 'portal'
          bridgeVersion = 1
          awaitingInit = true
          greet([event.origin])
          initTimer = setTimeout(() => {
            endInitWait()
            settle()
          }, INIT_WAIT_MS)
        }
        break
      }
      case MESSAGE_TYPES.locale: {
        if (!pinnedOrigin) return
        const next = readLocale(message.locale)
        if (!next) return
        locale = next
        break
      }
      case MESSAGE_TYPES.visibility: {
        if (!pinnedOrigin || typeof message.visible !== 'boolean') return
        hostVisible = message.visible
        visibilityChanged()
        return
      }
      case MESSAGE_TYPES.go: {
        if (!pinnedOrigin || !isSafeAppPath(message.path)) return
        const path = message.path
        for (const callback of [...goListeners]) callback(path)
        return
      }
      case MESSAGE_TYPES.viewport: {
        if (!pinnedOrigin) return
        const height = message.height
        if (typeof height !== 'number' || !Number.isFinite(height) || height < 0) return
        viewport = { height, keyboard: message.keyboard === true }
        const current = viewport
        for (const callback of [...viewportListeners]) callback(current)
        return
      }
      case MESSAGE_TYPES.confirmResult: {
        if (!pinnedOrigin) return
        answer(pendingConfirms, message.id, message.ok === true)
        return
      }
      case MESSAGE_TYPES.openTabResult: {
        if (!pinnedOrigin) return
        const result = (OPEN_TAB_RESULTS as readonly unknown[]).includes(message.result)
          ? (message.result as OpenTabResult)
          : 'unsupported'
        answer(pendingOpenTabs, message.id, result)
        return
      }
      case MESSAGE_TYPES.notificationsResult: {
        if (!pinnedOrigin) return
        const result = (NOTIFICATION_RESULTS as readonly unknown[]).includes(message.result)
          ? (message.result as NotificationPermissionResult)
          : 'unsupported'
        answer(pendingNotifications, message.id, result)
        return
      }
      default:
        return
    }

    if (themeState) theme = themeState.appearance
    paintAll()
    if (!wasSettled && settled()) settle()
    else flush()
    visibilityChanged()
    if (before !== `${surface}|${theme}|${locale}`) notify()
  }

  function currentPath(): string {
    const location = win.location
    return `${location?.pathname ?? '/'}${location?.search ?? ''}`
  }

  function reportCurrent() {
    const path = currentPath()
    if (path === lastReported) return
    const problem = appPathProblem(path)
    if (problem) {
      console.error(`marcapony-sdk/host: not reporting ${JSON.stringify(path)}: ${problem}`)
      return
    }
    lastReported = path
    send({ type: MESSAGE_TYPES.location, path })
  }

  function addListener<T>(set: Set<T>, callback: T): () => void {
    set.add(callback)
    return () => {
      set.delete(callback)
    }
  }

  const host: Host = {
    get surface() {
      return surface
    },
    get theme() {
      return theme
    },
    get locale() {
      return locale
    },
    get bridgeVersion() {
      return bridgeVersion
    },
    get visible() {
      return currentVisible()
    },
    get viewport() {
      return viewport
    },
    onChange(callback) {
      return addListener(listeners, callback)
    },
    onVisibility(callback) {
      return addListener(visibilityListeners, callback)
    },
    capabilities() {
      return capabilities
    },
    setTitle(title) {
      send({ type: MESSAGE_TYPES.title, title: String(title).slice(0, LIMITS.title) })
    },
    reportLocation(path) {
      const problem = appPathProblem(path)
      if (problem) {
        throw new TypeError(
          `marcapony-sdk/host: ${JSON.stringify(path)} is not a valid path: ${problem}`,
        )
      }
      lastReported = path
      send({ type: MESSAGE_TYPES.location, path })
    },
    trackLocation() {
      if (stopTracking) return stopTracking
      const history = win.history
      const originalPush = history?.pushState
      const originalReplace = history?.replaceState
      if (history && originalPush && originalReplace) {
        history.pushState = (...args: Parameters<History['pushState']>) => {
          originalPush.apply(history, args)
          reportCurrent()
        }
        history.replaceState = (...args: Parameters<History['replaceState']>) => {
          originalReplace.apply(history, args)
          reportCurrent()
        }
      }
      const onPop = () => reportCurrent()
      win.addEventListener('popstate', onPop)
      reportCurrent()
      stopTracking = () => {
        if (history && originalPush && originalReplace) {
          history.pushState = originalPush
          history.replaceState = originalReplace
        }
        win.removeEventListener?.('popstate', onPop)
        stopTracking = null
      }
      return stopTracking
    },
    navigate(path) {
      const problem = appPathProblem(path)
      if (problem) {
        console.error(`marcapony-sdk/host: not sending ${JSON.stringify(path)}: ${problem}`)
        return
      }
      lastReported = path
      send({ type: MESSAGE_TYPES.location, path })
    },
    onGo(callback) {
      return addListener(goListeners, callback)
    },
    toast(level, message) {
      if (!(TOAST_LEVELS as readonly string[]).includes(level) || !message) return
      const now = Date.now()
      while (toastTimes.length > 0 && now - toastTimes[0]! >= TOAST_WINDOW_MS) toastTimes.shift()
      if (toastTimes.length >= TOAST_LIMIT) return
      toastTimes.push(now)
      send(
        { type: MESSAGE_TYPES.toast, level, message: String(message).slice(0, LIMITS.toast) },
        'toast',
      )
    },
    confirm(options) {
      const title = String(options.title).slice(0, LIMITS.confirmTitle)
      const body = String(options.body ?? '').slice(0, LIMITS.confirmBody)
      if (!framed) {
        const text = body ? `${title}\n\n${body}` : title
        return Promise.resolve(typeof win.confirm === 'function' ? win.confirm(text) : false)
      }
      const ask = (): Promise<boolean> => {
        // A framed page may not open the browser's dialog (the frames are
        // sandboxed without modals), so only a host that confirms can ask.
        if (!capabilities.includes('confirm')) return Promise.resolve(false)
        const message: Record<string, unknown> = { type: MESSAGE_TYPES.confirm, title, body }
        if (options.confirmLabel) {
          message.confirmLabel = String(options.confirmLabel).slice(0, LIMITS.confirmLabel)
        }
        if (options.destructive) message.destructive = true
        // The person may take their time: a confirm never times out.
        return request(pendingConfirms, message, 'confirm', null, false)
      }
      return whenSettled(ask, false)
    },
    open(target) {
      if (!target || !(OPEN_TARGET_KINDS as readonly string[]).includes(target.kind)) return
      if (typeof target.id !== 'string' || !target.id) return
      send({ type: MESSAGE_TYPES.open, target: { kind: target.kind, id: target.id } }, 'open')
    },
    openInNewTab(path) {
      const target = path ?? currentPath()
      const problem = appPathProblem(target)
      if (problem) {
        return Promise.reject(
          new TypeError(
            `marcapony-sdk/host: ${JSON.stringify(target)} is not a valid path: ${problem}`,
          ),
        )
      }
      if (!framed) return Promise.resolve('unsupported')
      const ask = (): Promise<OpenTabResult> => {
        if (!capabilities.includes('open-tab')) return Promise.resolve('unsupported')
        return request(
          pendingOpenTabs,
          { type: MESSAGE_TYPES.openTab, path: target },
          'open-tab',
          OPEN_TAB_WAIT_MS,
          'unsupported',
        )
      }
      return whenSettled<OpenTabResult>(ask, 'unsupported')
    },
    openExternal(url) {
      const href = httpsHref(url)
      if (!href) {
        throw new TypeError(
          `marcapony-sdk/host: openExternal needs an https address, not ${JSON.stringify(url)}`,
        )
      }
      // Always the app's own window.open: the sandbox lets the tab escape it,
      // and `noopener` leaves the page no handle on the app.
      win.open(href, '_blank', 'noopener')
    },
    requestNotifications(options) {
      const category = options?.category
      if (!isNotificationCategoryId(category)) {
        return Promise.reject(
          new TypeError(
            `marcapony-sdk/host: ${JSON.stringify(category)} is not a notification category id (a-z, 0-9 and _, 2 to 32 characters, starting with a letter)`,
          ),
        )
      }
      const optInUrl = options.optInUrl
      const optInHref = optInUrl === undefined ? null : httpsHref(optInUrl)
      if (optInUrl !== undefined && !optInHref) {
        return Promise.reject(
          new TypeError(
            `marcapony-sdk/host: optInUrl must be an https address, not ${JSON.stringify(optInUrl)}`,
          ),
        )
      }
      const elsewhere = (): Promise<NotificationPermissionResult> => {
        if (optInHref) win.open(optInHref, '_blank', 'noopener')
        return Promise.resolve('unsupported')
      }
      if (!framed) return elsewhere()
      if (settled() && !capabilities.includes('notifications')) return elsewhere()
      const ask = (): Promise<NotificationPermissionResult> => {
        if (!capabilities.includes('notifications')) return Promise.resolve('unsupported')
        return request(
          pendingNotifications,
          { type: MESSAGE_TYPES.notifications, category },
          'notifications',
          NOTIFICATIONS_WAIT_MS,
          'unsupported',
        )
      }
      return whenSettled<NotificationPermissionResult>(ask, 'unsupported')
    },
    onViewport(callback) {
      return addListener(viewportListeners, callback)
    },
    askMarco(prompt) {
      const text = String(prompt).trim().slice(0, LIMITS.marcoPrompt)
      if (!text) return
      send({ type: MESSAGE_TYPES.marco, prompt: text }, 'dashboard')
    },
    reportIdentity(signedIn) {
      send({ type: MESSAGE_TYPES.identity, signedIn: signedIn === true }, 'dashboard')
    },
    reportError(message) {
      send(
        { type: MESSAGE_TYPES.error, message: String(message).slice(0, LIMITS.error) },
        'dashboard',
      )
    },
    applyTheme(element) {
      const target = element ?? win.document.documentElement
      targets.add(target)
      paint(target)
    },
  }

  hosts.set(win, host)

  if (framed) {
    win.addEventListener('message', onMessage)
    win.document?.addEventListener?.('visibilitychange', visibilityChanged)
    // The host cannot be addressed until it answers, so the greeting goes to
    // the origin it most likely has. A wrong guess is dropped by the browser.
    greet(guessParentOrigins(win))
  }

  return host
}
