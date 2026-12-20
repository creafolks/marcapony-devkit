/**
 * What a deploy did with the manifest's `apiScopes`, `placement` and
 * `dataAccess`. Scopes that only read published storefront data (or, in the
 * portal, only the signed-in person's own data) are granted at once; anything
 * else, and any wider placement or data access, becomes a request the
 * business owner approves on the app's page in the dashboard. The deploy never
 * waits for that: the app runs with what it holds.
 */
export interface DeployRequests {
  /** Scopes this deploy gave the app's keys. */
  granted: string[]
  /** Requests waiting for the owner, new or still open from an earlier deploy. */
  pending: PendingRequest[]
  /** Scopes taken away because the manifest no longer declares them. */
  removed: string[]
  /** The app's page in the dashboard, where the owner approves requests. */
  appPageUrl?: string | null
}

export type PendingRequest =
  | { kind: 'scope'; value: string; reason?: string | null }
  | { kind: 'placement'; value: string; dataAccess?: string | null }
  | { kind: 'data_access'; value: string }
  | { kind: 'browser_feature'; value: string; reason?: unknown }

/**
 * The lines `app deploy` prints about the requests. Empty when the platform
 * sent none (an older platform, or a manifest without `apiScopes` that asks
 * for nothing wider). Every field is read defensively: the answer comes from
 * a platform that may be older or newer than this CLI.
 */
export function deployRequestsLines(requests: DeployRequests | null | undefined): string[] {
  if (!requests || typeof requests !== 'object') return []
  const granted = stringsOf(requests.granted)
  const removed = stringsOf(requests.removed)
  const pending = Array.isArray(requests.pending)
    ? requests.pending.filter(
        (request): request is PendingRequest =>
          !!request && typeof request === 'object' && typeof request.value === 'string',
      )
    : []
  if (granted.length === 0 && removed.length === 0 && pending.length === 0) return []

  const lines: string[] = ['Permissions:']
  if (granted.length > 0) lines.push(`  Granted: ${granted.join(', ')}`)
  if (pending.length > 0) {
    lines.push("  Waiting for the owner's approval:")
    for (const request of pending) lines.push(`    - ${describePending(request)}`)
  }
  if (removed.length > 0) lines.push(`  Removed (no longer declared): ${removed.join(', ')}`)
  if (pending.length > 0) {
    const page = typeof requests.appPageUrl === 'string' && requests.appPageUrl
    lines.push(
      page
        ? `  The business owner approves them on the app page in the dashboard: ${page}`
        : '  The business owner approves them on the app page in the dashboard.',
      '  The app runs without them until then; a call that needs a waiting scope answers 403 insufficient_scope (ScopePendingError in marcapony-sdk). Neither this CLI nor an AI assistant can approve them.',
    )
  }
  return lines
}

/**
 * Printed when the platform holds the app off the business's own address: an
 * app an AI assistant created stays on its preview address until a person
 * takes it live in the dashboard.
 */
export const PRODUCTION_HELD_NOTICE =
  'This app is only on its preview address. It goes on the business\'s own address after a person presses "Yayına al" on the app page in the dashboard.'

/**
 * The first manifest format sends only a fixed set of fields, so `apiScopes`
 * in it would never reach the platform: no grant, no request and no message.
 */
export function apiScopesProblem(config: {
  manifest?: number
  apiScopes?: unknown
}): string | null {
  if (config.apiScopes === undefined) return null
  if (config.manifest === 2 || config.manifest === 3) return null
  return 'apiScopes needs "manifest": 2'
}

function describePending(request: PendingRequest): string {
  switch (request.kind) {
    case 'scope': {
      const reason =
        typeof request.reason === 'string' && request.reason ? ` ("${request.reason}")` : ''
      return `scope ${request.value}${reason}`
    }
    case 'placement': {
      const dataAccess =
        typeof request.dataAccess === 'string' && request.dataAccess
          ? `, data access ${request.dataAccess}`
          : ''
      return `placement ${request.value}${dataAccess}`
    }
    case 'data_access':
      return `data access ${request.value}`
    case 'browser_feature': {
      const reason = reasonText(request.reason)
      return `browser feature ${request.value}${reason ? ` ("${reason}")` : ''}`
    }
    default:
      return String((request as { value: string }).value)
  }
}

/** A reason as the platform may send it: a text, or `{ tr, en }`. */
function reasonText(reason: unknown): string | null {
  if (typeof reason === 'string') return reason || null
  if (typeof reason === 'object' && reason !== null) {
    const { en, tr } = reason as { en?: unknown; tr?: unknown }
    if (typeof en === 'string' && en) return en
    if (typeof tr === 'string' && tr) return tr
  }
  return null
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}
