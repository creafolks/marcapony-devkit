/** What `notifications.send` sends to one customer. */
export interface NotificationInput {
  /** The customer's id (`customers.id`), as in customer events. The customer needs a portal account. */
  customer: string
  /** A category the app declares under `notifications.categories` in marcapony.json. */
  category: string
  /** At most 60 characters. Shown on the lock screen: no personal data beyond what the customer expects. */
  title: string
  /** At most 160 characters. */
  body: string
  /** The path of the app the notification opens (`/rewards`), relative to the app. Omitted opens the app. */
  path?: string
  /** At most 32 of `A-Z a-z 0-9 _ -`. A newer notification with the same tag replaces one not delivered yet. */
  tag?: string
  /** At most 100 characters. The same key sends once, so a retried call never notifies twice. */
  idempotencyKey: string
}

/**
 * What a send ended with. `queued`: the platform wrote it to the customer's
 * inbox and delivers it to their devices. `simulated`: from a test
 * environment, or while the app is in test mode, the send was checked and
 * logged and nothing reached the customer.
 */
export interface SentNotification {
  id: string
  status: 'queued' | 'simulated'
}
