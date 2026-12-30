import { CliError } from './api.js'
import { cliFetch } from './client-info.js'
import type { DeviceCode } from './login-api.js'

/**
 * The platform routes behind `marcapony agency`: the device flow
 * (`/agency-cli/*`) and the credential's own surface (`/ext/v1/agency-cli/*`).
 * The credential goes only to these routes and only as a bearer header.
 */

export interface AgencyGrant {
  credential: string
  credentialId: string
  expiresAt: string
  user: { id: string; email: string | null }
  agency: { id: string; name: string | null }
}

export interface AgencyMe {
  user: { id: string; email: string | null }
  agency: { id: string; name: string | null }
  canCreateClients: boolean
  /** Whether the agency may open a client on a package. Absent on an older platform. */
  canChoosePackage?: boolean
}

export interface AgencyClient {
  clientId: string
  name: string
  slug: string
  domain: string | null
  plan?: { slug: string; name: string } | null
}

export interface AgencyPackage {
  slug: string
  name: string
  currency: string
  monthlyPriceMinor: number
  yearlyPriceMinor: number | null
}

export interface AgencyPackages {
  /** How many days a new client keeps its package with nothing to pay. */
  preparationDays: number
  packages: AgencyPackage[]
}

export interface NewAgencyClient {
  accountName: string
  defaultLocale: string
  supportedLocales: string[]
  idempotencyKey: string
  packageSlug?: string
  billingInterval?: 'monthly' | 'yearly'
}

export interface CreatedAgencyClient {
  id: string
  name?: string | null
  slug: string
  preparationEndsAt?: string | null
}

/** `{ error: { code, message } }` or `{ error, code }`. The body is never shown raw. */
async function failure(res: Response): Promise<CliError> {
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  const nested = body?.error
  const detail =
    nested && typeof nested === 'object'
      ? (nested as { code?: string; message?: string })
      : {
          code: typeof body?.code === 'string' ? body.code : undefined,
          message: typeof nested === 'string' ? nested : undefined,
        }
  const text = detail.message ?? `Request failed with status ${res.status}`
  return new CliError(detail.code ? `${text} (${detail.code})` : text, {
    code: detail.code,
    status: res.status,
  })
}

async function call<T>(
  fetchImpl: typeof fetch,
  url: string,
  init: { method?: string; credential?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetchImpl(url, {
    method: init.method ?? 'GET',
    redirect: 'error',
    // Without it a lost connection holds up a whole list.
    signal: AbortSignal.timeout(60_000),
    headers: {
      ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(init.credential ? { Authorization: `Bearer ${init.credential}` } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  })
  if (!res.ok) throw await failure(res)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export const requestAgencyDeviceCode = (
  apiRoot: string,
  client: { clientName: string; hostname?: string; os?: string; cliVersion?: string },
  fetchImpl: typeof fetch = cliFetch,
): Promise<DeviceCode> =>
  call(fetchImpl, `${apiRoot}/agency-cli/device-codes`, { method: 'POST', body: client })

export type AgencyPollResult =
  | { status: 'pending' }
  | { status: 'slow_down' }
  | { status: 'denied' }
  | { status: 'expired' }
  | { status: 'ok'; grant: AgencyGrant }

const POLL_STATUS: Record<string, 'pending' | 'slow_down' | 'denied' | 'expired'> = {
  authorization_pending: 'pending',
  slow_down: 'slow_down',
  access_denied: 'denied',
  expired_token: 'expired',
}

export async function pollAgencyDeviceToken(
  apiRoot: string,
  deviceCode: string,
  fetchImpl: typeof fetch = cliFetch,
): Promise<AgencyPollResult> {
  try {
    const grant = await call<AgencyGrant>(fetchImpl, `${apiRoot}/agency-cli/device-tokens`, {
      method: 'POST',
      body: { deviceCode },
    })
    return { status: 'ok', grant }
  } catch (err) {
    const status = err instanceof CliError && err.code ? POLL_STATUS[err.code] : undefined
    if (status) return { status }
    throw err
  }
}

const surface = (apiRoot: string) => `${apiRoot}/ext/v1/agency-cli`

export const fetchAgencyMe = (
  apiRoot: string,
  credential: string,
  fetchImpl: typeof fetch = cliFetch,
) => call<AgencyMe>(fetchImpl, `${surface(apiRoot)}/me`, { credential })

export const revokeAgencyLogin = (
  apiRoot: string,
  credential: string,
  fetchImpl: typeof fetch = cliFetch,
) =>
  call<void>(fetchImpl, `${surface(apiRoot)}/credentials/current`, { method: 'DELETE', credential })

export async function fetchAgencyClients(
  apiRoot: string,
  credential: string,
  fetchImpl: typeof fetch = cliFetch,
): Promise<AgencyClient[]> {
  const url = `${surface(apiRoot)}/clients`
  return (await call<{ clients: AgencyClient[] }>(fetchImpl, url, { credential })).clients
}

export const fetchAgencyPackages = (
  apiRoot: string,
  credential: string,
  fetchImpl: typeof fetch = cliFetch,
) => call<AgencyPackages>(fetchImpl, `${surface(apiRoot)}/packages`, { credential })

export const createAgencyClient = (
  apiRoot: string,
  credential: string,
  client: NewAgencyClient,
  fetchImpl: typeof fetch = cliFetch,
) =>
  call<CreatedAgencyClient>(fetchImpl, `${surface(apiRoot)}/clients`, {
    method: 'POST',
    credential,
    body: client,
  })
