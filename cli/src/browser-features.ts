/**
 * `browserFeatures` in marcapony.json: the browser features the app's frame
 * may use (the camera for a scanner, say). The platform owns the list and
 * checks it again; the CLI refuses a mistake before the build and says why.
 * Features the frame gets at deploy need no one's approval; the others wait
 * for the business owner on the app's page in the dashboard, and the frame
 * gets them only after that.
 */

/** Granted at deploy. */
export const AUTO_BROWSER_FEATURES = [
  'fullscreen',
  'clipboard-write',
  'web-share',
  'screen-wake-lock',
] as const

/** Granted when the business owner approves them in the dashboard. */
export const APPROVAL_BROWSER_FEATURES = [
  'camera',
  'microphone',
  'geolocation',
  'display-capture',
  'clipboard-read',
  'payment',
  'publickey-credentials-get',
  'storage-access',
] as const

export const BROWSER_FEATURES: readonly string[] = [
  ...AUTO_BROWSER_FEATURES,
  ...APPROVAL_BROWSER_FEATURES,
]

export const MAX_BROWSER_FEATURES = 12
/** A reason, per language, as the platform caps it. A blank one is dropped there. */
export const MAX_REASON_LENGTH = 200

const HARDWARE_FEATURES: readonly string[] = ['usb', 'serial', 'hid', 'bluetooth', 'midi']

/** Why the platform refuses a feature it knows, or null. */
function refusal(feature: string): string | null {
  if (feature === 'notifications') {
    return '"notifications" cannot be given to a frame: browsers never let a framed app ask. Use host.requestNotifications() from marcapony-sdk/host and declare the categories under "notifications"'
  }
  if (HARDWARE_FEATURES.includes(feature)) {
    return `"${feature}" is not offered to apps: hardware access stays with the browser`
  }
  return null
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function reasonProblem(feature: string, reason: unknown): string | null {
  const record = asRecord(reason)
  if (!record) return `the reason of "${feature}" is { "tr": "...", "en": "..." }`
  for (const [key, value] of Object.entries(record)) {
    if (key !== 'tr' && key !== 'en') {
      return `the reason of "${feature}" has only "tr" and "en", not "${key}"`
    }
    if (typeof value !== 'string') {
      return `the reason of "${feature}" in "${key}" is a text`
    }
    if (value.length > MAX_REASON_LENGTH) {
      return `the reason of "${feature}" in "${key}" has at most ${MAX_REASON_LENGTH} characters`
    }
  }
  return null
}

/** Every problem with `browserFeatures`; empty when the field is absent or right. */
export function browserFeaturesProblems(config: {
  manifest?: unknown
  browserFeatures?: unknown
}): string[] {
  const value = config.browserFeatures
  if (value === undefined) return []
  if (config.manifest !== 2 && config.manifest !== 3) return ['browserFeatures needs "manifest": 2']
  if (!Array.isArray(value)) {
    return ['browserFeatures is a list of feature names or { "feature", "reason" } objects']
  }
  const problems: string[] = []
  if (value.length > MAX_BROWSER_FEATURES) {
    problems.push(`browserFeatures has at most ${MAX_BROWSER_FEATURES} entries`)
  }
  const seen = new Set<string>()
  value.forEach((entry, index) => {
    const record = asRecord(entry)
    const feature = typeof entry === 'string' ? entry : record?.feature
    if (typeof feature !== 'string' || !feature) {
      problems.push(
        `browserFeatures[${index}] is a feature name or { "feature": "camera", "reason": { "tr": "...", "en": "..." } }`,
      )
      return
    }
    if (record) {
      const extra = Object.keys(record).find((key) => key !== 'feature' && key !== 'reason')
      if (extra) problems.push(`browserFeatures[${index}] has an unknown field "${extra}"`)
      if (record.reason !== undefined) {
        const problem = reasonProblem(feature, record.reason)
        if (problem) problems.push(problem)
      }
    }
    const refused = refusal(feature)
    if (refused) {
      problems.push(refused)
    } else if (!BROWSER_FEATURES.includes(feature)) {
      problems.push(
        `"${feature}" is not a browser feature apps can use. Known: ${BROWSER_FEATURES.join(', ')}`,
      )
    }
    if (seen.has(feature)) problems.push(`"${feature}" is listed twice in browserFeatures`)
    seen.add(feature)
  })
  return problems
}
