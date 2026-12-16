/**
 * The install bundle of a version 3 `marcapony.json`: customer segment
 * presets, e-mail templates and automation templates the owner installs from
 * the app. A deploy only stores them with the version; nothing is created in
 * the account until the owner installs a template or a segment.
 *
 * The checks here catch the common mistakes before the build. The platform
 * checks everything again at deploy, including the rule against the
 * automation catalogue.
 */

export interface LocalizedText {
  tr: string
  en?: string
}

/** A parameter the owner fills in at install, read as `{{params.<name>}}`. */
export interface BundleParamDeclaration {
  name: string
  type: 'text' | 'textarea' | 'number' | 'toggle' | 'select'
  label: LocalizedText
  help?: LocalizedText
  required?: boolean
  default?: string | number | boolean
  /** `number` only. */
  min?: number
  max?: number
  integer?: boolean
  /** `text` and `textarea` only. */
  maxLength?: number
  /** `select` only. */
  options?: Array<{ value: string; label: LocalizedText }>
}

export interface SegmentPresetDeclaration {
  key: string
  name: LocalizedText
  description?: LocalizedText
  params?: BundleParamDeclaration[]
  /** The customer segment rule format; a value may be `{{params.<name>}}`. */
  rules: { match: 'all' | 'any'; conditions: Array<Record<string, unknown>> }
}

export interface EmailTemplateDeclaration {
  key: string
  name: LocalizedText
  versions: Array<{ locale: string; subject: string; previewText?: string; html: string }>
}

export interface AutomationTemplateDeclaration {
  key: string
  title: LocalizedText
  description?: LocalizedText
  params?: BundleParamDeclaration[]
  requires?: { business?: Array<'googleReviewUrl'>; capabilities?: Array<'visit_source'> }
  /** The rule sends commercial messages: to a contact, with `{{optOutUrl}}`, to consented people. */
  commercial?: boolean
  /** Keys of `segments` the rule uses. */
  segments?: string[]
  /** Keys of `emailTemplates` the rule sends. */
  emailTemplates?: string[]
  rule: {
    name: LocalizedText
    trigger: Record<string, unknown>
    conditions?: Record<string, unknown> | null
    actions: Array<{ type: string; config?: Record<string, unknown> }>
    maxRunsPerDay?: number
  }
}

const BUNDLE_FIELDS = ['segments', 'emailTemplates', 'automationTemplates'] as const
const MAX_ENTRIES = 10
const MAX_PARAMS = 10
const KEY = /^[a-z][a-z0-9-]{0,47}$/
const PARAM_NAME = /^[a-z][A-Za-z0-9]{0,39}$/
const PARAM_TYPES = ['text', 'textarea', 'number', 'toggle', 'select']
const PLACEHOLDER = /\{\{\s*params\.([A-Za-z0-9]+)\s*\}\}/g
const WHOLE_PARAM = /^\{\{\s*params\.([A-Za-z0-9]+)\s*\}\}$/
/** The send_email switches a template may not set. */
const REFUSED_SEND_EMAIL_FIELDS = [
  'attachFormFiles',
  'attachFormFilesDespiteProtection',
  'includeProtectedStepOutputs',
  'coupon',
]
/** Triggers with an opt-out variable of their own. */
const TRIGGER_OPT_OUT: Record<string, string> = {
  'checkout.abandoned': 'checkout.optOutUrl',
  'reservation.after_end': 'reservation.optOutUrl',
  'visit.recorded': 'visit.optOutUrl',
  'segment.entered': 'segment.optOutUrl',
}

/**
 * The opt-out variables a commercial mail may print on these events:
 * `optOutUrl` always, and a trigger's own variable when every event shares it.
 */
function acceptedOptOutVariables(events: unknown): string[] {
  const list = Array.isArray(events) ? events.map(String) : []
  const own = new Set(list.map((event) => TRIGGER_OPT_OUT[event] ?? null))
  const [shared] = [...own]
  return own.size === 1 && shared ? ['optOutUrl', shared] : ['optOutUrl']
}

function printsAny(html: string, variables: string[]): boolean {
  return variables.some((variable) =>
    new RegExp(`\\{\\{\\{?\\s*${variable.replace('.', '\\.')}\\s*\\}?\\}\\}`).test(html),
  )
}
const TEMPLATE_STEPS = ['send_email', 'notify', 'wait', 'continue_if', 'run_app_action']

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function placeholdersIn(value: unknown): Set<string> {
  const found = new Set<string>()
  const visit = (node: unknown): void => {
    if (typeof node === 'string') {
      for (const match of node.matchAll(PLACEHOLDER)) {
        if (match[1]) found.add(match[1])
      }
    } else if (Array.isArray(node)) {
      node.forEach(visit)
    } else if (isObject(node)) {
      Object.values(node).forEach(visit)
    }
  }
  visit(value)
  return found
}

function localizedProblem(value: unknown, at: string): string | null {
  if (!isObject(value) || typeof value.tr !== 'string' || value.tr.trim() === '') {
    return `${at} needs a Turkish text: { "tr": "…", "en": "…" }`
  }
  return null
}

function paramNames(params: unknown): string[] {
  return Array.isArray(params) ? params.filter(isObject).map((param) => String(param.name)) : []
}

function paramProblems(params: unknown, at: string): string[] {
  if (params === undefined) return []
  if (!Array.isArray(params)) return [`${at} is a list`]
  const problems: string[] = []
  if (params.length > MAX_PARAMS) problems.push(`${at} holds at most ${MAX_PARAMS} parameters`)
  const seen = new Set<string>()
  params.forEach((param, index) => {
    const here = `${at}[${index}]`
    if (!isObject(param)) {
      problems.push(`${here} is an object`)
      return
    }
    if (typeof param.name !== 'string' || !PARAM_NAME.test(param.name)) {
      problems.push(`${here}.name starts with a lowercase letter and holds letters and digits`)
    } else if (seen.has(param.name)) {
      problems.push(`${here}.name "${param.name}" is used twice`)
    } else {
      seen.add(param.name)
    }
    if (!PARAM_TYPES.includes(String(param.type))) {
      problems.push(`${here}.type is one of ${PARAM_TYPES.join(', ')}`)
    }
    const label = localizedProblem(param.label, `${here}.label`)
    if (label) problems.push(label)
    if (param.type === 'select' && !Array.isArray(param.options)) {
      problems.push(`${here} is a select and lists its options`)
    }
  })
  return problems
}

function listProblems(list: unknown, field: string): string[] {
  if (!Array.isArray(list)) return [`${field} is a list`]
  const problems: string[] = []
  if (list.length > MAX_ENTRIES) problems.push(`${field} holds at most ${MAX_ENTRIES} entries`)
  const seen = new Set<string>()
  list.forEach((entry, index) => {
    const key = isObject(entry) ? entry.key : undefined
    if (typeof key !== 'string' || !KEY.test(key)) {
      problems.push(
        `${field}[${index}].key starts with a lowercase letter and holds lowercase letters, digits and -`,
      )
    } else if (seen.has(key)) {
      problems.push(`${field}[${index}].key "${key}" is used twice`)
    } else {
      seen.add(key)
    }
  })
  return problems
}

/**
 * What is wrong with the install bundle a file states, one line per problem;
 * empty when it is valid or absent.
 */
export function bundleProblems(config: {
  manifest?: unknown
  segments?: unknown
  emailTemplates?: unknown
  automationTemplates?: unknown
  events?: unknown
  actions?: unknown
}): string[] {
  const declared = BUNDLE_FIELDS.filter((field) => config[field] !== undefined)
  if (declared.length === 0) return []
  if (config.manifest !== 3) {
    return declared.map((field) => `${field} needs "manifest": 3`)
  }
  const problems: string[] = []
  for (const field of declared) problems.push(...listProblems(config[field], field))
  if (problems.length > 0) return problems

  const segments = (config.segments ?? []) as Array<Record<string, unknown>>
  const emails = (config.emailTemplates ?? []) as Array<Record<string, unknown>>
  const templates = (config.automationTemplates ?? []) as Array<Record<string, unknown>>
  const segmentKeys = new Set(segments.map((segment) => String(segment.key)))
  const emailByKey = new Map(emails.map((email) => [String(email.key), email]))
  const ownEvents = new Set(
    (Array.isArray(config.events) ? config.events : [])
      .filter(isObject)
      .map((event) => String(event.name)),
  )
  const ownActions = new Set(
    (Array.isArray(config.actions) ? config.actions : [])
      .filter(isObject)
      .map((action) => String(action.name)),
  )

  segments.forEach((segment, index) => {
    const at = `segments[${index}]`
    const name = localizedProblem(segment.name, `${at}.name`)
    if (name) problems.push(name)
    problems.push(...paramProblems(segment.params, `${at}.params`))
    if (!isObject(segment.rules) || !Array.isArray(segment.rules.conditions)) {
      problems.push(`${at}.rules has "match" and a list of "conditions"`)
    }
    const params = new Set(paramNames(segment.params))
    for (const placeholder of placeholdersIn(segment.rules)) {
      if (!params.has(placeholder)) {
        problems.push(`${at}.rules reads {{params.${placeholder}}}, which is not one of its params`)
      }
    }
  })

  emails.forEach((email, index) => {
    const at = `emailTemplates[${index}]`
    const name = localizedProblem(email.name, `${at}.name`)
    if (name) problems.push(name)
    if (!Array.isArray(email.versions) || email.versions.length === 0) {
      problems.push(`${at}.versions lists at least one version: { locale, subject, html }`)
      return
    }
    const users = templates.filter(
      (template) =>
        Array.isArray(template.emailTemplates) && template.emailTemplates.includes(email.key),
    )
    for (const placeholder of placeholdersIn(email.versions)) {
      const everyUser =
        users.length > 0 &&
        users.every((template) => paramNames(template.params).includes(placeholder))
      if (!everyUser) {
        problems.push(
          `${at} reads {{params.${placeholder}}}, which every automation template that lists it must declare`,
        )
      }
    }
  })

  templates.forEach((template, index) => {
    const at = `automationTemplates[${index}]`
    const title = localizedProblem(template.title, `${at}.title`)
    if (title) problems.push(title)
    problems.push(...paramProblems(template.params, `${at}.params`))
    const listedSegments = Array.isArray(template.segments) ? template.segments.map(String) : []
    const listedEmails = Array.isArray(template.emailTemplates)
      ? template.emailTemplates.map(String)
      : []
    for (const key of listedSegments) {
      if (!segmentKeys.has(key))
        problems.push(`${at}.segments names "${key}", which is not declared`)
    }
    for (const key of listedEmails) {
      if (!emailByKey.has(key)) {
        problems.push(`${at}.emailTemplates names "${key}", which is not declared`)
      }
    }
    const rule = template.rule
    if (!isObject(rule) || !isObject(rule.trigger) || !Array.isArray(rule.actions)) {
      problems.push(`${at}.rule has a name, a trigger and a list of actions`)
      return
    }
    const ruleName = localizedProblem(rule.name, `${at}.rule.name`)
    if (ruleName) problems.push(ruleName)
    const params = new Set(paramNames(template.params))
    for (const placeholder of placeholdersIn(rule)) {
      if (!params.has(placeholder)) {
        problems.push(`${at}.rule reads {{params.${placeholder}}}, which is not one of its params`)
      }
    }
    const trigger = rule.trigger
    if (typeof trigger.segment === 'string' && !listedSegments.includes(trigger.segment)) {
      problems.push(
        `${at}.rule.trigger.segment "${trigger.segment}" must be listed in its segments`,
      )
    }
    for (const event of Array.isArray(trigger.appEvents) ? trigger.appEvents : []) {
      if (!ownEvents.has(String(event))) {
        problems.push(
          `${at}.rule.trigger.appEvents names "${event}", which the app does not declare`,
        )
      }
    }
    let mailsContact = false
    rule.actions.forEach((action, position) => {
      const here = `${at}.rule.actions[${position}]`
      if (!isObject(action)) {
        problems.push(`${here} is an object`)
        return
      }
      if (!TEMPLATE_STEPS.includes(String(action.type))) {
        problems.push(`${here}.type is one of ${TEMPLATE_STEPS.join(', ')}`)
      }
      const actionConfig = isObject(action.config) ? action.config : {}
      if (action.type === 'send_email') {
        if (actionConfig.to === 'fixed') {
          const whole =
            typeof actionConfig.address === 'string'
              ? actionConfig.address.match(WHOLE_PARAM)
              : null
          const param = whole
            ? (Array.isArray(template.params) ? template.params : [])
                .filter(isObject)
                .find((entry) => entry.name === whole[1])
            : undefined
          if (param?.type !== 'text' || param.default !== undefined || param.required !== true) {
            problems.push(
              `${here}.config.address is exactly one {{params.<name>}} of a required text param without a default, so the owner types it`,
            )
          }
        }
        for (const field of REFUSED_SEND_EMAIL_FIELDS) {
          if (field in actionConfig) {
            problems.push(`${here}.config.${field} is not available in a template`)
          }
        }
        const key = actionConfig.emailTemplate
        if (typeof key !== 'string' || !listedEmails.includes(key)) {
          problems.push(`${here}.config.emailTemplate names one of the template's emailTemplates`)
        } else if (actionConfig.to === 'contact') {
          mailsContact = true
          const email = emailByKey.get(key)
          const versions = email && Array.isArray(email.versions) ? email.versions : []
          const accepted = acceptedOptOutVariables(trigger.events)
          const printsOptOut = versions.every(
            (version) => isObject(version) && printsAny(String(version.html ?? ''), accepted),
          )
          if (template.commercial === true && !printsOptOut) {
            problems.push(
              `${here}: a commercial mail to the contact prints {{optOutUrl}} in every version of "${key}"`,
            )
          }
        }
      }
      if (action.type === 'run_app_action') {
        if (actionConfig.appId !== undefined) {
          problems.push(`${here}.config leaves out appId: a template calls the app's own actions`)
        }
        if (!ownActions.has(String(actionConfig.action))) {
          problems.push(`${here}.config.action names one of the app's declared actions`)
        }
      }
    })
    if (template.commercial === true) {
      if (trigger.type !== 'event' || Array.isArray(trigger.appEvents)) {
        problems.push(
          `${at} is commercial, so its rule starts on a platform event that names a person (an order, a form, a customer, a booking, a deal, a visit or a segment entry)`,
        )
      }
      if (!mailsContact) {
        problems.push(
          `${at} is commercial, so its rule sends an e-mail to the contact (to: "contact")`,
        )
      }
    }
  })
  return problems
}
