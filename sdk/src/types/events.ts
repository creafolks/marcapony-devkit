/** A value an event carries: scalars only, as the event's `fields` declare them. */
export type EventData = Record<string, string | number | boolean | null>

/**
 * What an emit ended with. `id` names the stored event. From a test
 * environment, or while the app is in test mode, the event is checked and
 * then left out: `ignored` is `'test'`, there is no `id`, and no automation
 * runs. An event that declares `customer` or `recordedBy` in `marcapony.json`
 * is kept as a test row for 7 days instead, and still runs no automation.
 */
export type EmittedEvent = { id: string; ignored?: undefined } | { ignored: 'test'; id?: undefined }
