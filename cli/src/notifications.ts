/**
 * `notifications` in marcapony.json: the categories of notifications the app
 * sends its customers (`mp.notifications.send` in marcapony-sdk). Each
 * category becomes a switch the customer has in the portal. The platform
 * checks the block again; the CLI refuses a mistake before the build.
 */

export const MAX_NOTIFICATION_CATEGORIES = 10
export const NOTIFICATIONS_SCOPE = 'notifications:send'
/** A category label, per language, as the platform caps it. */
export const MAX_CATEGORY_LABEL = 60

const CATEGORY_ID = /^[a-z][a-z0-9_]{1,31}$/
const CATEGORY_KEYS: readonly string[] = ['id', 'label', 'kind', 'emailFallback']

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function declaresScope(apiScopes: unknown, scope: string): boolean {
  if (!Array.isArray(apiScopes)) return false
  return apiScopes.some((entry) => entry === scope || asRecord(entry)?.scope === scope)
}

function categoryProblems(category: unknown, index: number, seen: Set<string>): string[] {
  const where = `notifications.categories[${index}]`
  const record = asRecord(category)
  if (!record) return [`${where} is { "id", "label": { "tr", "en" }, "kind": "transactional" }`]
  const problems: string[] = []
  const extra = Object.keys(record).find((key) => !CATEGORY_KEYS.includes(key))
  if (extra) problems.push(`${where} has an unknown field "${extra}"`)
  const id = record.id
  if (typeof id !== 'string' || !CATEGORY_ID.test(id)) {
    problems.push(`${where}.id is 2 to 32 of a-z, 0-9 and _, starting with a letter`)
  } else {
    if (seen.has(id)) problems.push(`the notification category "${id}" is declared twice`)
    seen.add(id)
  }
  const label = asRecord(record.label)
  if (!label || typeof label.tr !== 'string' || !label.tr.trim()) {
    problems.push(`${where}.label needs "tr", the name the customer sees (and "en")`)
  } else {
    if (label.tr.trim().length > MAX_CATEGORY_LABEL) {
      problems.push(`${where}.label.tr has at most ${MAX_CATEGORY_LABEL} characters`)
    }
    if (label.en !== undefined && (typeof label.en !== 'string' || !label.en.trim())) {
      problems.push(`${where}.label.en is a text`)
    } else if (typeof label.en === 'string' && label.en.trim().length > MAX_CATEGORY_LABEL) {
      problems.push(`${where}.label.en has at most ${MAX_CATEGORY_LABEL} characters`)
    }
    const extraLabel = Object.keys(label).find((key) => key !== 'tr' && key !== 'en')
    if (extraLabel) problems.push(`${where}.label has only "tr" and "en", not "${extraLabel}"`)
  }
  if (record.kind === 'marketing') {
    problems.push(
      `${where}: marketing notifications are not offered; a category is "kind": "transactional", about something the customer did or has with the business`,
    )
  } else if (record.kind !== 'transactional') {
    problems.push(`${where}.kind is "transactional"`)
  }
  if (record.emailFallback !== undefined && typeof record.emailFallback !== 'boolean') {
    problems.push(`${where}.emailFallback is true or false`)
  }
  return problems
}

/** Why the app's data access cannot send to customers, or null. */
function dataAccessProblem(config: { placement?: unknown; dataAccess?: unknown }): string | null {
  if (config.placement === 'dashboard') {
    return 'notifications go to customers: a dashboard app works with team data'
  }
  if (config.dataAccess !== undefined && config.dataAccess !== 'customer') {
    return `notifications go to the app's customers, so the app needs "dataAccess": "customer" (it is "${String(config.dataAccess)}")`
  }
  return null
}

/**
 * Every problem with `notifications` and the `notifications:send` scope;
 * empty when neither is declared or both are right. The scope alone, on an
 * app that does not work with customer data, is refused as the platform
 * refuses it.
 */
export function notificationsProblems(config: {
  manifest?: unknown
  placement?: unknown
  dataAccess?: unknown
  apiScopes?: unknown
  notifications?: unknown
}): string[] {
  const value = config.notifications
  if (value === undefined) {
    if (config.manifest !== 2 && config.manifest !== 3) return []
    if (!declaresScope(config.apiScopes, NOTIFICATIONS_SCOPE)) return []
    const problem = dataAccessProblem(config)
    return problem ? [`the "${NOTIFICATIONS_SCOPE}" scope: ${problem}`] : []
  }
  if (config.manifest !== 2 && config.manifest !== 3) return ['notifications needs "manifest": 2']
  const block = asRecord(value)
  if (!block) return ['notifications is { "categories": [...] }']
  const problems: string[] = []
  const extra = Object.keys(block).find((key) => key !== 'categories')
  if (extra) problems.push(`notifications has an unknown field "${extra}"`)
  const categories = block.categories
  if (!Array.isArray(categories) || categories.length === 0) {
    problems.push('notifications.categories lists 1 to 10 categories')
  } else {
    if (categories.length > MAX_NOTIFICATION_CATEGORIES) {
      problems.push(
        `notifications.categories has at most ${MAX_NOTIFICATION_CATEGORIES} categories`,
      )
    }
    const seen = new Set<string>()
    categories.forEach((category, index) => {
      problems.push(...categoryProblems(category, index, seen))
    })
  }
  const accessProblem = dataAccessProblem(config)
  if (accessProblem) problems.push(accessProblem)
  if (!declaresScope(config.apiScopes, NOTIFICATIONS_SCOPE)) {
    problems.push(
      `notifications needs the "${NOTIFICATIONS_SCOPE}" scope in apiScopes; the business owner approves it on the app's page`,
    )
  }
  return problems
}
