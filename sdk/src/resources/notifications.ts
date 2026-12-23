import { appPathProblem, isNotificationCategoryId } from '../host-protocol.js'
import { path } from '../path.js'
import { type Transport, unwrap } from '../transport.js'
import type { NotificationInput, SentNotification } from '../types/index.js'

const TAG = /^[A-Za-z0-9_-]{1,32}$/

/** What is wrong with an input before it is sent, or null. The platform checks it again. */
function inputProblem(input: NotificationInput): string | null {
  if (!input || typeof input !== 'object') return 'the input is an object'
  if (typeof input.customer !== 'string' || !input.customer) return 'customer is a customer id'
  if (!isNotificationCategoryId(input.category)) {
    return 'category is a category id the app declares (a-z, 0-9 and _, 2 to 32 characters)'
  }
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 60) {
    return 'title has 1 to 60 characters'
  }
  if (typeof input.body !== 'string' || !input.body.trim() || input.body.length > 160) {
    return 'body has 1 to 160 characters'
  }
  if (input.path !== undefined) {
    const problem = appPathProblem(input.path)
    if (problem) return `path: ${problem}`
  }
  if (input.tag !== undefined && (typeof input.tag !== 'string' || !TAG.test(input.tag))) {
    return 'tag has at most 32 of A-Z, a-z, 0-9, _ and -'
  }
  if (
    typeof input.idempotencyKey !== 'string' ||
    !input.idempotencyKey ||
    input.idempotencyKey.length > 100
  ) {
    return 'idempotencyKey has 1 to 100 characters'
  }
  return null
}

export function notificationsResource(t: Transport) {
  return {
    /**
     * Notifies one customer: a row in their portal inbox, and a push to the
     * devices where they turned notifications on for this app and category.
     * `await mp.notifications.send({ customer, category: 'reward', title,
     * body, path: '/rewards', idempotencyKey: `reward-${stampId}` })`.
     *
     * Needs `notifications` in marcapony.json with the category, and the
     * `notifications:send` scope the owner approves. Only transactional
     * notifications about something the customer did or has with the
     * business: a reward that is ready, a booking reminder, an order status.
     *
     * Throws a `TypeError` for an input that cannot be valid, before any
     * request. The platform answers `ValidationError` (400 `invalid_*`),
     * `InsufficientScopeError` (403 `scope_missing`, or `ScopePendingError`
     * while the owner has not approved it), `NotificationCategoryError` (403
     * `category_unknown`), `NotFoundError` (404 `customer_not_found`),
     * `NoPortalUserError` (409 `no_portal_user`: the customer has no portal
     * account) and `RateLimitError` (429 `quota_exceeded`, never retried).
     * From a test environment, or in test mode, it answers
     * `{ status: 'simulated' }` and nothing reaches the customer.
     *
     * Server only: it needs the app key, so it is not on `forRequest()`.
     */
    send: (input: NotificationInput): Promise<SentNotification> => {
      const problem = inputProblem(input)
      if (problem) {
        return Promise.reject(new TypeError(`marcapony-sdk: notifications.send: ${problem}`))
      }
      const body: Record<string, string> = {
        customer: input.customer,
        category: input.category,
        title: input.title,
        body: input.body,
        idempotencyKey: input.idempotencyKey,
      }
      if (input.path !== undefined) body.path = input.path
      if (input.tag !== undefined) body.tag = input.tag
      // The key travels in the body only: the platform sends once per key,
      // and a refusal (scope still waiting, no portal account yet, the day's
      // quota) is answered afresh when the same key is tried again later.
      return t
        .request<{ data: SentNotification }>({
          method: 'POST',
          path: path`/notifications`,
          body,
          retrySafe: true,
        })
        .then(unwrap)
    },
  }
}

export type NotificationsResource = ReturnType<typeof notificationsResource>
