/**
 * The app's side of the conversation with the page that frames it. Inside the
 * Marcapony dashboard a team app is shown in a frame; this module lets the app
 * follow the dashboard's light or dark choice, set the page title, ask for a
 * confirmation, show a toast, open a record or hand a prompt to Marco. Import
 * from `marcapony-sdk/host`; the server client stays in `marcapony-sdk`.
 *
 * Outside a frame (the app opened on its own address, or a test) there is no
 * host: every call is a safe no-op and `confirm` falls back to the browser's
 * own dialog. Inside a frame `confirm` needs the dashboard: a framed page may
 * not open the browser's dialog, so in the portal it resolves false and the
 * app draws its own.
 *
 * Only messages from the parent window are read. Beyond the theme, a message
 * from the dashboard counts only when it comes from one of the dashboard's own
 * origins, and every message the app sends goes to the origin of the page that
 * answered, never to `*`.
 */

/** The dashboard's own origins; a frame claiming to be the dashboard must come from one of them. */
export const DASHBOARD_ORIGINS: readonly string[] = [
  'https://app.marcapony.com',
  'https://staging-app.marcapony.com',
  'http://localhost:3000',
]

export type HostSurface = 'dashboard' | 'portal' | 'standalone'
export type HostTheme = 'light' | 'dark'
export type HostLocale = 'tr' | 'en'
export type ToastLevel = 'info' | 'success' | 'error'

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
  kind: 'customer' | 'order' | 'reservation' | 'product'
  id: string
}

export interface Host {
  /** Where the app is shown. `standalone` until a frame answers, and for good when there is none. */
  readonly surface: HostSurface
  /** The person's light or dark choice in the host. `light` when there is no host. */
  readonly theme: HostTheme
  /** The language of the host. The browser's language when there is no host. */
  readonly locale: HostLocale
  /** Runs when the surface, theme or locale changes. Returns a function that stops listening. */
  onChange: (callback: (host: Host) => void) => () => void
  /** Sets the title the host shows for the app (at most 120 characters). */
  setTitle: (title: string) => void
  /** Moves the host to this path of the app (for example `/orders`); it keeps the app's address in the URL. */
  navigate: (path: string) => void
  toast: (level: ToastLevel, message: string) => void
  /**
   * Asks in the dashboard's own dialog. Resolves false when the person cancels.
   * Inside the portal it resolves false at once: draw your own dialog there.
   */
  confirm: (options: ConfirmOptions) => Promise<boolean>
  /** Opens a record on its page in the dashboard. */
  open: (target: OpenTarget) => void
  /** Puts a prompt into Marco's message box; the person still sends it. */
  askMarco: (prompt: string) => void
  /** Tells the host whether the app has an identity. `false` makes the host offer to open the app in its own tab. */
  reportIdentity: (signedIn: boolean) => void
  /** Tells the host the app failed to start or lost its footing. */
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

const COLOR_VARIABLES: ReadonlyArray<readonly [string, string]> = [
  ['background', '--background'],
  ['foreground', '--foreground'],
  ['card', '--card'],
  ['primary', '--primary'],
  ['primaryForeground', '--primary-foreground'],
  ['primaryText', '--primary-text'],
  ['popover', '--popover'],
  ['popoverForeground', '--popover-foreground'],
  ['muted', '--muted'],
  ['mutedForeground', '--muted-foreground'],
  ['destructive', '--destructive'],
  ['success', '--success'],
  ['warning', '--warning'],
  ['border', '--border'],
  ['ring', '--ring'],
  ['chart1', '--chart-1'],
  ['chart2', '--chart-2'],
  ['chart3', '--chart-3'],
  ['chart4', '--chart-4'],
  ['chart5', '--chart-5'],
]

const RGB = /^rgb\((\d{1,3}) (\d{1,3}) (\d{1,3})\)$/
const RADIUS = /^\d+(\.\d+)?(rem|px|em)$/
const FONT_STACK = /^[\w\s"',-]{1,200}$/
const OPEN_KINDS: readonly string[] = ['customer', 'order', 'reservation', 'product']
const TOAST_LEVELS: readonly string[] = ['info', 'success', 'error']
const TOAST_LIMIT = 5
const TOAST_WINDOW_MS = 10_000
const QUEUE_LIMIT = 20
/** How long a confirm asked before the host spoke waits for it. */
const CONFIRM_WAIT_MS = 5_000

interface ThemeState {
  appearance: HostTheme
  /** CSS variable name to its `r g b` value. */
  variables: Map<string, string>
}

interface Outgoing {
  message: Record<string, unknown>
  /** Whether a portal host understands it; the rest only reach a dashboard. */
  portal: boolean
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function triplet(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const match = RGB.exec(value)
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
  for (const [key, variable] of COLOR_VARIABLES) {
    const value = triplet(colors[key])
    if (value) variables.set(variable, value)
  }
  if (typeof theme.radius === 'string' && RADIUS.test(theme.radius)) {
    variables.set('--radius', theme.radius)
  }
  if (typeof theme.fontFamily === 'string' && FONT_STACK.test(theme.fontFamily)) {
    variables.set('--font-sans', theme.fontFamily)
  }
  return { appearance: theme.appearance === 'dark' ? 'dark' : 'light', variables }
}

function readLocale(value: unknown): HostLocale | null {
  return value === 'tr' || value === 'en' ? value : null
}

function isSafePath(path: string): boolean {
  if (path.length > 2000 || !path.startsWith('/') || path.startsWith('//')) return false
  if (path.includes('\\')) return false
  for (let i = 0; i < path.length; i++) {
    if (path.charCodeAt(i) < 32) return false
  }
  return true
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
  const listeners = new Set<(host: Host) => void>()
  const targets = new Set<HTMLElement>()
  const appliedVariables = new WeakMap<HTMLElement, string[]>()
  const pendingConfirms = new Map<string, (ok: boolean) => void>()
  let queue: Outgoing[] = []
  const pinWaiters = new Set<() => void>()
  const toastTimes: number[] = []
  let confirmSeq = 0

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

  function transmit(item: Outgoing) {
    if (!pinnedOrigin) return
    if (surface === 'portal' && !item.portal) return
    win.parent.postMessage(item.message, pinnedOrigin)
  }

  function send(message: Record<string, unknown>, portal = false) {
    if (!framed) return
    const item = { message, portal }
    if (pinnedOrigin) {
      transmit(item)
      return
    }
    // The host has not spoken yet: keep the call until it says what it is.
    queue.push(item)
    if (queue.length > QUEUE_LIMIT) queue = queue.slice(-QUEUE_LIMIT)
  }

  function flush() {
    const items = queue
    queue = []
    for (const item of items) transmit(item)
  }

  function notify() {
    for (const callback of [...listeners]) callback(host)
  }

  function onMessage(event: MessageEvent) {
    if (event.source !== win.parent) return
    const message = asRecord(event.data)
    if (!message || typeof message.type !== 'string') return
    if (pinnedOrigin && event.origin !== pinnedOrigin) return

    const before = `${surface}|${theme}|${locale}`
    switch (message.type) {
      case 'mp:init': {
        const claimed = message.surface === 'dashboard' ? 'dashboard' : 'portal'
        if (claimed === 'dashboard' && !DASHBOARD_ORIGINS.includes(event.origin)) return
        surface = claimed
        pinnedOrigin = event.origin
        const next = readTheme(message.theme)
        if (next) themeState = next
        const nextLocale = readLocale(message.locale)
        if (nextLocale) locale = nextLocale
        break
      }
      case 'mp:theme': {
        const next = readTheme(message.theme)
        if (!next) return
        themeState = next
        if (!pinnedOrigin) {
          // A portal only sends the theme, so a theme alone says "portal".
          pinnedOrigin = event.origin
          surface = DASHBOARD_ORIGINS.includes(event.origin) ? surface : 'portal'
        }
        break
      }
      case 'mp:locale': {
        if (!pinnedOrigin) return
        const next = readLocale(message.locale)
        if (!next) return
        locale = next
        break
      }
      case 'mp:confirm:result': {
        if (!pinnedOrigin || surface !== 'dashboard') return
        const id = typeof message.id === 'string' ? message.id : ''
        const resolve = pendingConfirms.get(id)
        if (!resolve) return
        pendingConfirms.delete(id)
        resolve(message.ok === true)
        return
      }
      default:
        return
    }

    if (themeState) theme = themeState.appearance
    paintAll()
    if (pinnedOrigin) {
      flush()
      for (const waiter of [...pinWaiters]) waiter()
    }
    if (before !== `${surface}|${theme}|${locale}`) notify()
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
    onChange(callback) {
      listeners.add(callback)
      return () => {
        listeners.delete(callback)
      }
    },
    setTitle(title) {
      send({ type: 'mp:title', title: String(title).slice(0, 120) }, true)
    },
    navigate(path) {
      if (typeof path !== 'string' || !isSafePath(path)) return
      send({ type: 'mp:navigate', path }, true)
    },
    toast(level, message) {
      if (!TOAST_LEVELS.includes(level) || !message) return
      const now = Date.now()
      while (toastTimes.length > 0 && now - toastTimes[0]! >= TOAST_WINDOW_MS) toastTimes.shift()
      if (toastTimes.length >= TOAST_LIMIT) return
      toastTimes.push(now)
      send({ type: 'mp:toast', level, message: String(message).slice(0, 300) })
    },
    confirm(options) {
      const title = String(options.title).slice(0, 80)
      const body = String(options.body ?? '').slice(0, 400)
      if (!framed) {
        const text = body ? `${title}\n\n${body}` : title
        return Promise.resolve(typeof win.confirm === 'function' ? win.confirm(text) : false)
      }
      const ask = (): Promise<boolean> => {
        // A framed page may not open the browser's dialog (the frames are
        // sandboxed without modals), so only the dashboard can ask.
        if (surface !== 'dashboard') return Promise.resolve(false)
        confirmSeq += 1
        const id = `c${confirmSeq}-${Math.random().toString(36).slice(2, 10)}`
        return new Promise<boolean>((resolve) => {
          pendingConfirms.set(id, resolve)
          const message: Record<string, unknown> = { type: 'mp:confirm', id, title, body }
          if (options.confirmLabel) message.confirmLabel = String(options.confirmLabel).slice(0, 30)
          if (options.destructive) message.destructive = true
          send(message)
        })
      }
      if (pinnedOrigin) return ask()
      // Asked before the host spoke: wait for it to say what it is.
      return new Promise<boolean>((resolve) => {
        const waiter = () => {
          pinWaiters.delete(waiter)
          clearTimeout(timer)
          ask().then(resolve)
        }
        const timer = setTimeout(() => {
          pinWaiters.delete(waiter)
          resolve(false)
        }, CONFIRM_WAIT_MS)
        pinWaiters.add(waiter)
      })
    },
    open(target) {
      if (!target || !OPEN_KINDS.includes(target.kind)) return
      if (typeof target.id !== 'string' || !target.id) return
      send({ type: 'mp:open', target: { kind: target.kind, id: target.id } })
    },
    askMarco(prompt) {
      const text = String(prompt).trim().slice(0, 2000)
      if (!text) return
      send({ type: 'mp:marco', prompt: text })
    },
    reportIdentity(signedIn) {
      send({ type: 'mp:identity', signedIn: signedIn === true })
    },
    reportError(message) {
      send({ type: 'mp:error', message: String(message).slice(0, 300) })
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
    // The host cannot be addressed until it answers, so the greeting goes to
    // the origin it most likely has. A wrong guess is dropped by the browser.
    for (const origin of guessParentOrigins(win)) {
      win.parent.postMessage({ type: 'mp:ready' }, origin)
    }
  }

  return host
}
