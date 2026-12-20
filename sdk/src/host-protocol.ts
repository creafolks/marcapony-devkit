/**
 * The messages a framed Marcapony app and the page that frames it (the
 * customer portal, the dashboard, a site section) exchange with
 * `postMessage`, as one dependency-free module: the message types and their
 * payloads, the host capabilities, the theme keys and the path rule. Both
 * sides use it, so the app and every host agree on what a valid message is.
 *
 * Import from `marcapony-sdk/host-protocol`. An app normally uses
 * `connectHost()` from `marcapony-sdk/host`, which speaks this protocol.
 *
 * Version 1 is the original set (`mp:ready`, `mp:init`, `mp:theme`,
 * `mp:locale`, `mp:visibility`, `mp:title`, `mp:navigate`, `mp:toast`,
 * `mp:confirm`, `mp:open`, `mp:marco`, `mp:identity`, `mp:error`). Version 2
 * adds the capability handshake, location reports, host navigation, a new tab
 * through the host, the notification opt-in and the visual viewport. Unknown
 * types are ignored on both sides, so a newer side never breaks an older one.
 */

/** The bridge version this module describes. It only grows. */
export const BRIDGE_VERSION = 2

/** Where the app is framed, as a host names itself in `mp:init`. Version 1 dashboards say `dashboard`. */
export type WireSurface = 'portal' | 'panel' | 'site'

/** What a host can do for the app beyond theme, title, location and visibility. */
export const CAPABILITIES = [
  'toast',
  'confirm',
  'open',
  'open-tab',
  'notifications',
  'go',
  'viewport',
] as const

export type Capability = (typeof CAPABILITIES)[number]

export function isCapability(value: unknown): value is Capability {
  return typeof value === 'string' && (CAPABILITIES as readonly string[]).includes(value)
}

export const MESSAGE_TYPES = {
  ready: 'mp:ready',
  init: 'mp:init',
  theme: 'mp:theme',
  locale: 'mp:locale',
  visibility: 'mp:visibility',
  location: 'mp:location',
  /** The version 1 name of `mp:location`; hosts accept it as an alias until SDK 1.0. */
  navigate: 'mp:navigate',
  go: 'mp:go',
  title: 'mp:title',
  openTab: 'mp:open-tab',
  openTabResult: 'mp:open-tab:result',
  notifications: 'mp:notifications',
  notificationsResult: 'mp:notifications:result',
  viewport: 'mp:viewport',
  toast: 'mp:toast',
  confirm: 'mp:confirm',
  confirmResult: 'mp:confirm:result',
  open: 'mp:open',
  marco: 'mp:marco',
  identity: 'mp:identity',
  error: 'mp:error',
} as const

export type MessageType = (typeof MESSAGE_TYPES)[keyof typeof MESSAGE_TYPES]

/** Theme colour keys and the CSS variable each one is written to (`r g b` values). */
export const THEME_COLORS = [
  ['background', '--background'],
  ['foreground', '--foreground'],
  ['card', '--card'],
  ['cardForeground', '--card-foreground'],
  ['popover', '--popover'],
  ['popoverForeground', '--popover-foreground'],
  ['primary', '--primary'],
  ['primaryForeground', '--primary-foreground'],
  ['primaryText', '--primary-text'],
  ['secondary', '--secondary'],
  ['secondaryForeground', '--secondary-foreground'],
  ['muted', '--muted'],
  ['mutedForeground', '--muted-foreground'],
  ['accent', '--accent'],
  ['accentForeground', '--accent-foreground'],
  ['destructive', '--destructive'],
  ['destructiveForeground', '--destructive-foreground'],
  ['success', '--success'],
  ['warning', '--warning'],
  ['border', '--border'],
  ['input', '--input'],
  ['ring', '--ring'],
  ['chart1', '--chart-1'],
  ['chart2', '--chart-2'],
  ['chart3', '--chart-3'],
  ['chart4', '--chart-4'],
  ['chart5', '--chart-5'],
] as const

export type ThemeColorKey = (typeof THEME_COLORS)[number][0]

/** The keys alone, in the order of `THEME_COLORS`. */
export const THEME_COLOR_KEYS: readonly ThemeColorKey[] = THEME_COLORS.map(([key]) => key)

/** A theme as a host sends it. Colours are CSS `rgb(r g b)` strings; a key the host could not read is left out. */
export interface ThemePayload {
  appearance: 'light' | 'dark'
  colors: Partial<Record<ThemeColorKey, string>>
  /** A CSS length in `rem`, `px` or `em`. */
  radius?: string
  /** A font stack of family names. */
  fontFamily?: string
}

/** A colour value: `rgb(r g b)` with channels 0 to 255. */
export const THEME_RGB = /^rgb\((\d{1,3}) (\d{1,3}) (\d{1,3})\)$/
export const THEME_RADIUS = /^\d+(\.\d+)?(rem|px|em)$/
export const THEME_FONT_STACK = /^[\w\s"',-]{1,200}$/

export const LIMITS = {
  path: 1000,
  title: 120,
  toast: 300,
  confirmTitle: 80,
  confirmBody: 400,
  confirmLabel: 30,
  marcoPrompt: 2000,
  error: 300,
  /** Request ids of `mp:open-tab`, `mp:notifications` and `mp:confirm`. */
  id: 100,
} as const

export const TOAST_LEVELS = ['info', 'success', 'error'] as const
export type ToastLevel = (typeof TOAST_LEVELS)[number]

export const OPEN_TARGET_KINDS = ['customer', 'order', 'reservation', 'product'] as const
export type OpenTargetKind = (typeof OPEN_TARGET_KINDS)[number]

export const OPEN_TAB_RESULTS = ['opened', 'blocked', 'unsupported'] as const
export type OpenTabResult = (typeof OPEN_TAB_RESULTS)[number]

export const NOTIFICATION_RESULTS = ['granted', 'denied', 'unsupported', 'needs_install'] as const
export type NotificationPermissionResult = (typeof NOTIFICATION_RESULTS)[number]

/** A notification category id as `marcapony.json` declares it under `notifications.categories`. */
export const NOTIFICATION_CATEGORY_ID = /^[a-z][a-z0-9_]{1,31}$/

export function isNotificationCategoryId(value: unknown): value is string {
  return typeof value === 'string' && NOTIFICATION_CATEGORY_ID.test(value)
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/**
 * Why a path of the app fails the path rule, or null when it passes. The rule,
 * the same on the platform and in both hosts: it starts with `/`, is at most
 * 1,000 characters, and holds no `//` anywhere (a query included), no
 * backslash and no control character; its path part (before `?` or `#`) has
 * no `.` or `..` segment and no encoded dot, slash or backslash (`%2e`,
 * `%2f`, `%5c` in any case). Encode an address carried in a query
 * (`?next=https%3A%2F%2F...`). A browser resolves those, so a path that passed without the
 * check could reach another origin or walk out of an app mounted under a path.
 */
export function appPathProblem(path: unknown): string | null {
  if (typeof path !== 'string') return 'a path is a string'
  if (!path.startsWith('/')) return 'a path starts with "/"'
  if (path.length > LIMITS.path) return `a path is at most ${LIMITS.path} characters`
  if (path.includes('\\')) return 'a path has no backslash'
  if (hasControlCharacter(path)) return 'a path has no control characters'
  if (path.includes('//')) return 'a path has no "//"'
  const pathPart = path.split(/[?#]/, 1)[0] ?? ''
  if (/%(2e|2f|5c)/i.test(pathPart)) return 'a path has no encoded ".", "/" or "\\"'
  if (pathPart.split('/').some((segment) => segment === '.' || segment === '..')) {
    return 'a path has no "." or ".." segment'
  }
  return null
}

/** Whether a path of the app passes the path rule (see `appPathProblem`). */
export function isSafeAppPath(path: unknown): path is string {
  return appPathProblem(path) === null
}

/** app → host: the app is listening. `bridge: 2` asks for `mp:init`; no field means version 1. */
export interface ReadyMessage {
  type: 'mp:ready'
  bridge?: 2
}

/** host → app: the answer to `mp:ready`. */
export interface InitMessage {
  type: 'mp:init'
  surface: WireSurface
  bridgeVersion: number
  theme: ThemePayload
  locale: string
  /** The path of the app the host shows, relative to the app. */
  path: string
  visible: boolean
  /** What this host implements; nothing else is sent to it. */
  capabilities: Capability[]
}

export interface ThemeMessage {
  type: 'mp:theme'
  theme: ThemePayload
}

export interface LocaleMessage {
  type: 'mp:locale'
  locale: string
}

/** host → app: whether the frame is on screen. A hidden cached frame gets no `visibilitychange` of its own. */
export interface VisibilityMessage {
  type: 'mp:visibility'
  visible: boolean
}

/** app → host: the app is now at this path (the host writes it into its own address with replaceState). */
export interface LocationMessage {
  type: 'mp:location' | 'mp:navigate'
  path: string
}

/** host → app: move inside the app to this path without a reload. */
export interface GoMessage {
  type: 'mp:go'
  path: string
}

export interface TitleMessage {
  type: 'mp:title'
  title: string
}

/** app → host: open this path of the app in a new tab, through the host. */
export interface OpenTabMessage {
  type: 'mp:open-tab'
  id: string
  path: string
}

export interface OpenTabResultMessage {
  type: 'mp:open-tab:result'
  id: string
  result: OpenTabResult
}

/** app → host: ask the customer to turn on notifications of this category. */
export interface NotificationsMessage {
  type: 'mp:notifications'
  id: string
  category: string
}

export interface NotificationsResultMessage {
  type: 'mp:notifications:result'
  id: string
  result: NotificationPermissionResult
}

/** host → app: the visual viewport the frame gets, and whether an on-screen keyboard takes part of it. */
export interface ViewportMessage {
  type: 'mp:viewport'
  height: number
  keyboard: boolean
}

export interface ToastMessage {
  type: 'mp:toast'
  level: ToastLevel
  message: string
}

export interface ConfirmMessage {
  type: 'mp:confirm'
  id: string
  title: string
  body: string
  confirmLabel?: string
  destructive?: boolean
}

export interface ConfirmResultMessage {
  type: 'mp:confirm:result'
  id: string
  ok: boolean
}

export interface OpenMessage {
  type: 'mp:open'
  target: { kind: OpenTargetKind; id: string }
}

export interface MarcoMessage {
  type: 'mp:marco'
  prompt: string
}

export interface IdentityMessage {
  type: 'mp:identity'
  signedIn: boolean
}

export interface ErrorMessage {
  type: 'mp:error'
  message: string
}

/** Every message an app sends. */
export type AppToHostMessage =
  | ReadyMessage
  | LocationMessage
  | TitleMessage
  | OpenTabMessage
  | NotificationsMessage
  | ToastMessage
  | ConfirmMessage
  | OpenMessage
  | MarcoMessage
  | IdentityMessage
  | ErrorMessage

/** Every message a host sends. */
export type HostToAppMessage =
  | InitMessage
  | ThemeMessage
  | LocaleMessage
  | VisibilityMessage
  | GoMessage
  | OpenTabResultMessage
  | NotificationsResultMessage
  | ViewportMessage
  | ConfirmResultMessage
