import { path } from '../path.js'
import { create, get, type Transport } from '../transport.js'
import type {
  EmittedEvent,
  EventData,
  EventSummary,
  EventSummaryParams,
  RequestOptions,
} from '../types/index.js'

export function eventsResource(t: Transport) {
  return {
    /**
     * Says that something happened in the app, so the owner's automations can
     * react: `await mp.events.emit('prize_won', { prize: '10% off' })`.
     *
     * `name` is an event the app declares under `events` in marcapony.json,
     * and `data` holds the fields that event declares; anything else is
     * refused with a `ValidationError` that names the field. From a test
     * environment, or while the app is in test mode, the call is checked and
     * answers `{ ignored: 'test' }` instead of throwing; nothing is stored
     * and no automation runs.
     *
     * Server only: it needs the app key, and the platform refuses it for a
     * signed-in person, so it is not on `forRequest()`. Pass an
     * `idempotencyKey` to make a retried emit count once.
     */
    emit: (name: string, data: EventData = {}, options?: RequestOptions): Promise<EmittedEvent> =>
      create(t, path`/events`, { event: name, data }, options),
    /**
     * How often the app's own customer events (those that declare `customer`
     * in marcapony.json) were recorded, per week, and by how many customers:
     * the numbers behind an owner report. Counts only, never a customer's
     * rows, and never another app's events. Test rows are not counted.
     * Server only, like `emit`.
     */
    summary: (params: EventSummaryParams): Promise<EventSummary> =>
      get(t, path`/events/summary`, {
        events: params.events.join(','),
        from: params.from,
        to: params.to,
      }),
  }
}

export type EventsResource = ReturnType<typeof eventsResource>
