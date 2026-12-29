import type { LibraryItemDiagnostics } from './types/library-items.js'

export interface ApiFieldError {
  field: string
  message: string
}

/**
 * Base error for every non-2xx /ext/v1 response. `code` is the closed set the
 * surface promises; subclasses exist so `instanceof` switching works without
 * string-matching.
 */
export class MarcaponyError extends Error {
  readonly status: number
  readonly code: string
  readonly fields: ApiFieldError[]
  /**
   * What the platform sent with the error beyond the message, such as the
   * findings of a refused library item version; null when it sent nothing.
   */
  readonly details: Record<string, unknown> | null = null

  constructor(status: number, code: string, message: string, fields: ApiFieldError[] = []) {
    super(message)
    this.name = new.target.name
    this.status = status
    this.code = code
    this.fields = fields
  }
}

export class UnauthorizedError extends MarcaponyError {}
/**
 * The app key lacks a scope the call needs (`insufficient_scope`, status 403).
 * `scope` names it, for example `"availability:read"`, so the app can tell
 * the owner which permission to turn on; null when the platform did not say.
 */
export class InsufficientScopeError extends MarcaponyError {
  readonly scope: string | null

  constructor(
    status: number,
    code: string,
    message: string,
    fields: ApiFieldError[] = [],
    scope: string | null = null,
  ) {
    super(status, code, message, fields)
    this.scope = scope
  }
}
/**
 * The app asked for the scope the call needs and the business owner has not
 * approved it yet (`insufficient_scope` with `details.pending: true`, status
 * 403). The app keeps running without it. The owner approves or rejects the
 * request on the app's page in the Marcapony dashboard; once approved, the
 * same call works without a new deploy. Nobody can approve it from the app,
 * the CLI or an AI assistant. Catching `InsufficientScopeError` also catches
 * this one.
 */
export class ScopePendingError extends InsufficientScopeError {}
export class PermissionDeniedError extends MarcaponyError {}
export class NotFoundError extends MarcaponyError {}
export class ValidationError extends MarcaponyError {}
export class PluginRequiredError extends MarcaponyError {}
export class TierLimitError extends MarcaponyError {}
export class RateLimitError extends MarcaponyError {
  /** Seconds to wait, from the Retry-After header when present. */
  readonly retryAfter: number | null

  constructor(
    status: number,
    code: string,
    message: string,
    fields: ApiFieldError[],
    retryAfter: number | null,
  ) {
    super(status, code, message, fields)
    this.retryAfter = retryAfter
  }
}
export class ConflictError extends MarcaponyError {}
/**
 * A booking invite ran out before its customer picked a time
 * (`invite_expired`, status 410). The business can make a new link; ask the
 * customer to request one.
 */
export class InviteExpiredError extends MarcaponyError {}

/**
 * The code the customer typed for a booking invite is not the one e-mailed
 * (`verification_code_invalid`, status 422). `attemptsRemaining` says how
 * many more tries the code allows; at 0, ask for a new code. Null when the
 * platform did not say.
 */
export class InviteCodeInvalidError extends MarcaponyError {
  get attemptsRemaining(): number | null {
    const value = this.details?.attemptsRemaining
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  }
}

/**
 * The booking invite has no code that can still be checked: it ran out
 * (`verification_code_expired`, status 410), was tried too many times
 * (`verification_code_exhausted`, status 409), or none was asked for. Ask for
 * a new one with `reservationInvites.requestCode()`.
 */
export class InviteCodeExpiredError extends MarcaponyError {}
/**
 * The collection already holds as many records as its `maxRows` allows
 * (`collection_full`): per customer on a customer collection, in all on a
 * shared one. Replacing or deleting a record still works; this is the app's
 * own limit, not the plan's.
 */
export class CollectionFullError extends MarcaponyError {}
export class ServerError extends MarcaponyError {}
/**
 * The app sent a notification in a category its live version does not
 * declare under `notifications.categories` (`category_unknown`, status 403).
 */
export class NotificationCategoryError extends PermissionDeniedError {}
/**
 * The customer has no portal account, so there is nowhere to notify them
 * (`no_portal_user`, status 409). Nothing was sent.
 */
export class NoPortalUserError extends ConflictError {}

/**
 * A library item version that did not compile (`compile_failed`, status
 * 422). The item is unchanged; `diagnostics` carries the compiler's findings.
 */
export class LibraryCompileError extends ValidationError {
  get diagnostics(): LibraryItemDiagnostics {
    return (this.details ?? {}) as LibraryItemDiagnostics
  }
}

/**
 * A library item version that removes or retypes an input a placed section
 * fills, or adds one without a default (`incompatible_inputs`, status 422).
 * Keep the old inputs and add new keys instead.
 */
export class IncompatibleInputsError extends ValidationError {
  get diagnostics(): LibraryItemDiagnostics {
    return (this.details ?? {}) as LibraryItemDiagnostics
  }
}

/**
 * A library item that ships with the app's releases (`package_item`, status
 * 409): its versions come from the package, not from `libraryItems.write()`.
 */
export class PackageItemError extends ConflictError {}

/**
 * The character cannot answer this app right now: it is switched off, paused,
 * not enabled for apps, or characters are paused platform-wide
 * (`persona_unavailable`, `feature_paused`). Show something like "the
 * shopkeeper is resting" instead of an error.
 */
export class PersonaUnavailableError extends MarcaponyError {}

/**
 * A spending or usage cap of characters was reached (see
 * `PERSONA_LIMIT_CODES`; `code` says which). A cap does not clear in seconds,
 * so no request is ever retried on one.
 */
export class PersonaLimitError extends MarcaponyError {}

/**
 * A check has to pass before the call (`verification_required`). On a persona
 * chat (status 401): the conversation was started with `requireVerification`
 * and needs a fresh bot check; verify the visitor (for example with
 * Turnstile), call `chat.verify()`, then send the message again. On a booking
 * invite (status 403): the business asks for the e-mailed code and the call
 * carried no valid proof; ask for a code, check it, and book again with the
 * proof `checkCode()` returned.
 */
export class VerificationRequiredError extends MarcaponyError {}

/** The codes `PersonaLimitError` carries. */
export const PERSONA_LIMIT_CODES = [
  'account_daily_credit_cap',
  'daily_limit_reached',
  'monthly_limit_reached',
  'persona_daily_cap',
  'persona_monthly_cap',
  'app_daily_cap',
  'conversation_limit_reached',
  'test_mode_daily_cap',
  'beta_budget_reached',
] as const

export type PersonaLimitCode = (typeof PERSONA_LIMIT_CODES)[number]

const ERROR_BY_CODE: Record<
  string,
  new (
    status: number,
    code: string,
    message: string,
    fields: ApiFieldError[],
  ) => MarcaponyError
> = {
  unauthorized: UnauthorizedError,
  insufficient_scope: InsufficientScopeError,
  permission_denied: PermissionDeniedError,
  not_found: NotFoundError,
  collection_not_found: NotFoundError,
  // Staff keeping a customer's records: the customer is not the business's.
  customer_not_found: NotFoundError,
  index_not_declared: ValidationError,
  index_building: ConflictError,
  collection_full: CollectionFullError,
  validation_failed: ValidationError,
  plugin_required: PluginRequiredError,
  tier_limit_exceeded: TierLimitError,
  conflict: ConflictError,
  package_item: PackageItemError,
  compile_failed: LibraryCompileError,
  incompatible_inputs: IncompatibleInputsError,
  slot_taken: ConflictError,
  change_window_closed: ConflictError,
  invite_expired: InviteExpiredError,
  verification_code_invalid: InviteCodeInvalidError,
  verification_code_expired: InviteCodeExpiredError,
  verification_code_exhausted: InviteCodeExpiredError,
  // The business does not ask for a code, no code can reach this customer,
  // or the app is in test mode without a test recipient: `code` says which.
  verification_not_required: ConflictError,
  verification_unavailable: ConflictError,
  test_recipients_missing: ConflictError,
  verification_send_failed: ServerError,
  invalid_identity: UnauthorizedError,
  scoped_route_required: PermissionDeniedError,
  identity_required: PermissionDeniedError,
  write_not_allowed: PermissionDeniedError,
  server_only: PermissionDeniedError,
  // The customer pass: a pass that is not valid here, or one that ran out
  // (ask the customer to show it again), and the platform without its secret.
  invalid_pass: ValidationError,
  pass_expired: ValidationError,
  pass_unavailable: ServerError,
  server_error: ServerError,
  service_unavailable: ServerError,
  invalid_history: ValidationError,
  persona_unavailable: PersonaUnavailableError,
  feature_paused: PersonaUnavailableError,
  verification_required: VerificationRequiredError,
  category_unknown: NotificationCategoryError,
  no_portal_user: NoPortalUserError,
  ...Object.fromEntries(PERSONA_LIMIT_CODES.map((code) => [code, PersonaLimitError])),
}

/**
 * Not every non-2xx body comes from /ext/v1 — a proxy, gateway or CDN in front
 * of it answers with HTML and no envelope. Defaulting those to `server_error`
 * would misclassify an edge 429 (losing Retry-After) and an edge 404, so fall
 * back to the status the same way the surface maps its own codes.
 */
const CODE_BY_STATUS: Record<number, string> = {
  400: 'validation_failed',
  401: 'unauthorized',
  403: 'permission_denied',
  404: 'not_found',
  409: 'conflict',
  422: 'validation_failed',
  429: 'rate_limited',
}

/**
 * The app emitted as many events as one day allows (`event_quota`, status
 * 429). Raised as a `RateLimitError` and never retried: the count starts again
 * the next day.
 */
export const EVENT_QUOTA_CODE = 'event_quota'

/**
 * A notification quota was used up (`quota_exceeded`, status 429): the app's
 * sends for the day, or a customer's. Raised as a `RateLimitError` and never
 * retried: the count starts again the next day.
 */
export const NOTIFICATION_QUOTA_CODE = 'quota_exceeded'

/** The `/ext/v1` error envelope. */
interface ErrorBody {
  error?: {
    code?: string
    message?: string
    fields?: ApiFieldError[]
    details?: Record<string, unknown>
  }
}

/**
 * The message alone must be enough to debug from a log line — integrators
 * routinely log only `error.message`, so it carries the request line, status,
 * code, and any field-level detail alongside the server's message.
 */
export function errorFromResponse(
  status: number,
  body: ErrorBody | null,
  retryAfterHeader: string | null,
  request?: { method: string; path: string },
): MarcaponyError {
  const code = body?.error?.code ?? CODE_BY_STATUS[status] ?? 'server_error'
  const fields = body?.error?.fields ?? []
  const serverMessage = body?.error?.message ?? `Request failed with status ${status}`
  const fieldsSuffix = fields.length
    ? ` [${fields.map((f) => `${f.field}: ${f.message}`).join('; ')}]`
    : ''
  const prefix = request ? `${request.method} ${request.path} → ${status} ${code}: ` : ''
  const message = `${prefix}${serverMessage}${fieldsSuffix}`

  if (code === 'rate_limited' || code === EVENT_QUOTA_CODE || code === NOTIFICATION_QUOTA_CODE) {
    // A negative or non-numeric Retry-After (HTTP-date form, a broken proxy)
    // must not become a negative sleep — fall back to exponential backoff.
    const parsed = retryAfterHeader === null ? NaN : Number(retryAfterHeader)
    const retryAfter = Number.isFinite(parsed) && parsed >= 0 ? parsed : null
    return withDetails(
      new RateLimitError(status, code, message, fields, retryAfter),
      body?.error?.details,
    )
  }

  if (code === 'insufficient_scope' || code === 'scope_missing') {
    const details = body?.error?.details
    const ScopeErrorClass = details?.pending === true ? ScopePendingError : InsufficientScopeError
    return new ScopeErrorClass(
      status,
      code,
      message,
      fields,
      missingScopeOf(details, serverMessage),
    )
  }

  // `invalid_<field>` codes name the field that failed a check.
  const ErrorClass =
    ERROR_BY_CODE[code] ??
    (code.startsWith('invalid_') && status === 400 ? ValidationError : MarcaponyError)
  return withDetails(new ErrorClass(status, code, message, fields), body?.error?.details)
}

/** Sets the platform's `details` on an error made from a response. */
function withDetails<E extends MarcaponyError>(
  error: E,
  details: Record<string, unknown> | undefined,
): E {
  if (details && typeof details === 'object' && !Array.isArray(details)) {
    ;(error as { details: Record<string, unknown> | null }).details = details
  }
  return error
}

/**
 * The scope a missing-scope answer names: `details.scope` when the platform
 * sends it, else the quoted name in its message (`This key lacks the
 * "records:read" scope`).
 */
function missingScopeOf(
  details: Record<string, unknown> | undefined,
  message: string,
): string | null {
  if (typeof details?.scope === 'string' && details.scope) return details.scope
  return /lacks the "([^"]+)" scope/.exec(message)?.[1] ?? null
}

/**
 * Whether an error must never be retried whatever its status: a character
 * cap or a pause does not clear in seconds, and retrying it only adds load.
 */
export function isPermanentPersonaError(error: unknown): boolean {
  return error instanceof PersonaLimitError || error instanceof PersonaUnavailableError
}
