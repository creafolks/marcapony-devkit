/** A value an event carries: scalars only, as the event's `fields` declare them. */
export type EventData = Record<string, string | number | boolean | null>

/**
 * What an emit ended with. `id` names the stored event. From a test
 * environment, or while the app is in test mode, the event is checked and
 * then left out: `ignored` is `'test'`, there is no `id`, and no automation
 * runs. For an event that declares `customer` or `recordedBy` in
 * `marcapony.json` the platform also keeps a test row for 7 days; the answer
 * is the same `{ ignored: 'test' }` without an `id`.
 */
export type EmittedEvent = { id: string; ignored?: undefined } | { ignored: 'test'; id?: undefined }

/** Filters of `events.summary`. */
export interface EventSummaryParams {
  /** The app's own event names, at least one and at most 20. */
  events: string[]
  /** First day, `YYYY-MM-DD` in the account's time zone. Defaults to twelve weeks before `to`. */
  from?: string
  /** Last day, inclusive. Defaults to today. At most 26 weeks after `from`. */
  to?: string
}

/** One week of one event type: how many times it was recorded, and for how many customers. */
export interface EventSummaryWeek {
  /** The Monday the week starts on, `YYYY-MM-DD`. */
  weekStart: string
  /** The event's type key, `app:<appId>.<event>`. */
  type: string
  count: number
  customers: number
}

/**
 * Counts of the app's customer events in a range. `newCustomers` had no
 * earlier event of these types before the range; `returningCustomers` did.
 * Together they are the customers active in the range.
 */
export interface EventSummary {
  weeks: EventSummaryWeek[]
  newCustomers: number
  returningCustomers: number
}
