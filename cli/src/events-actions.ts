/**
 * `events`, `actions` and `actionsPath` in `marcapony.json`: what an app says
 * happened and what it can be asked to do. An event is emitted from the app's
 * server (`mp.events.emit(name, data)` in the SDK) and can start an
 * automation; an action is a handler the platform calls on the app
 * (`actionsHandler` in the SDK). Checked here with the platform's rules so a
 * mistake is reported before the build; the platform checks again on deploy.
 */

export const FIELD_TYPES = ['string', 'number', 'boolean', 'date'] as const
export type FieldType = (typeof FIELD_TYPES)[number]

export const ACTION_EFFECTS = ['read', 'write'] as const
export type ActionEffect = (typeof ACTION_EFFECTS)[number]

export const ACTION_CALLERS = ['automation', 'agent', 'member'] as const
export type ActionCaller = (typeof ACTION_CALLERS)[number]
/** Names kept for later versions; a manifest that lists one is refused. */
export const RESERVED_ACTION_CALLERS = ['customer', 'public'] as const

export const MAX_EVENTS = 20
export const MAX_ACTIONS = 20
export const MAX_FIELDS = 20
export const MAX_LABEL_CHARS = 80
export const MAX_DESCRIPTION_CHARS = 500
export const MAX_ACTIONS_PATH_CHARS = 200
export const DEFAULT_ACTIONS_PATH = '/_actions'
/** Paths below it belong to the platform and never reach the app. */
const RESERVED_PATH_PREFIX = '/_marcapony/'

/** One value of an event's data, or of an action's input or output. Scalars only. */
export interface FieldDeclaration {
  /** Letters, digits and underscores, starting with a letter. */
  key: string
  /** What the automation builder shows. At most 80 characters. */
  label: string
  type: FieldType
}

export interface InputFieldDeclaration extends FieldDeclaration {
  /** A call without this value is refused before it reaches the app. */
  required?: boolean
}

export interface EventDeclaration {
  /** Lower case letters, digits and underscores, starting with a letter. */
  name: string
  label: string
  /** At most 500 characters. */
  description?: string
  /** The values `data` may carry. At most 20. */
  fields?: FieldDeclaration[]
  /**
   * The key of a `string` field that holds the customer's id. The platform
   * refuses an emit whose value is missing or is not a customer of the
   * account, and also writes the event to that customer's event log.
   */
  customer?: string
  /**
   * The key of a `string` field that holds the portal user who did it. The
   * platform refuses an emit whose value is not a portal user of the account.
   */
  recordedBy?: string
}

export interface ActionDeclaration {
  /** Lower case letters, digits and underscores, starting with a letter. */
  name: string
  label: string
  /** What the automation builder and an agent read to decide when to call it. */
  description: string
  /** `read` changes nothing; `write` does, and an agent asks before calling it. */
  effect: ActionEffect
  /** Who may call it. `["automation"]` when omitted. */
  callers?: ActionCaller[]
  /** One of the app's `permissions` ids; a person needs it to call the action on a team app. */
  permission?: string
  input?: InputFieldDeclaration[]
  output?: FieldDeclaration[]
  /** Events of this app the action may emit; the owner's account map shows the link. */
  emits?: string[]
}

const NAME_PATTERN = /^[a-z][a-z0-9_]{0,47}$/
/**
 * Plain segments only: the platform calls `<actionsPath>/<action>`, so a
 * trailing slash, a dot segment, a query or an encoded character would name a
 * path other than the one written.
 */
const ACTIONS_PATH_PATTERN = /^(\/[A-Za-z0-9_-]+)+$/
const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,47}$/
const EVENT_KEYS = ['name', 'label', 'description', 'fields', 'customer', 'recordedBy']
const ACTION_KEYS = [
  'name',
  'label',
  'description',
  'effect',
  'callers',
  'permission',
  'input',
  'output',
  'emits',
]
const FIELD_KEYS = ['key', 'label', 'type']
const INPUT_FIELD_KEYS = [...FIELD_KEYS, 'required']

const NAME_RULE =
  'must be lower case letters, digits and underscores, starting with a letter (at most 48)'

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function unknownKeys(value: Record<string, unknown>, known: string[]): string[] {
  return Object.keys(value).filter((key) => !known.includes(key))
}

function isText(value: unknown, max: number): boolean {
  return typeof value === 'string' && value.length >= 1 && value.length <= max
}

function labelProblems(value: unknown, at: string): string[] {
  return isText(value, MAX_LABEL_CHARS)
    ? []
    : [`${at}.label must be a text of 1 to ${MAX_LABEL_CHARS} characters`]
}

function fieldProblems(fields: unknown, at: string, input: boolean): string[] {
  if (fields === undefined) return []
  if (!Array.isArray(fields)) return [`${at} must be a list`]
  const problems: string[] = []
  if (fields.length > MAX_FIELDS) problems.push(`${at} has more than ${MAX_FIELDS} entries`)
  const keys = new Set<string>()
  fields.forEach((field: unknown, i) => {
    const here = `${at}[${i}]`
    if (!isObject(field)) {
      problems.push(`${here} must be an object with key, label and type`)
      return
    }
    for (const key of unknownKeys(field, input ? INPUT_FIELD_KEYS : FIELD_KEYS)) {
      problems.push(`${here}.${key} is not a known field`)
    }
    if (typeof field.key !== 'string' || !KEY_PATTERN.test(field.key)) {
      problems.push(
        `${here}.key must be letters, digits and underscores, starting with a letter (at most 48)`,
      )
    } else if (keys.has(field.key)) {
      problems.push(`${here}.key "${field.key}" is duplicated`)
    } else {
      keys.add(field.key)
    }
    problems.push(...labelProblems(field.label, here))
    if (!FIELD_TYPES.includes(field.type as FieldType)) {
      problems.push(`${here}.type must be one of ${FIELD_TYPES.join(', ')}`)
    }
    if (input && field.required !== undefined && typeof field.required !== 'boolean') {
      problems.push(`${here}.required must be true or false`)
    }
  })
  return problems
}

function nameProblems(value: unknown, at: string, names: Set<string>): string[] {
  if (typeof value !== 'string' || !NAME_PATTERN.test(value)) return [`${at}.name ${NAME_RULE}`]
  if (names.has(value)) return [`${at}.name "${value}" is duplicated`]
  names.add(value)
  return []
}

function descriptionProblems(value: unknown, at: string, required: boolean): string[] {
  if (value === undefined && !required) return []
  if (isText(value, MAX_DESCRIPTION_CHARS)) return []
  return [
    required
      ? `${at}.description is required: a text of 1 to ${MAX_DESCRIPTION_CHARS} characters that says what the action does`
      : `${at}.description must be a text of 1 to ${MAX_DESCRIPTION_CHARS} characters`,
  ]
}

/**
 * `customer` and `recordedBy` name the field of the event that holds the id,
 * so each must be the key of one of the event's own `string` fields.
 */
function eventFieldRefProblems(
  event: Record<string, unknown>,
  at: string,
  ref: 'customer' | 'recordedBy',
): string[] {
  const value = event[ref]
  if (value === undefined) return []
  const fields: unknown[] = Array.isArray(event.fields) ? event.fields : []
  const field = fields.find(
    (entry): entry is Record<string, unknown> => isObject(entry) && entry.key === value,
  )
  if (typeof value === 'string' && field?.type === 'string') return []
  const what = ref === 'customer' ? "the customer's id" : 'the portal user who did it'
  if (typeof value !== 'string' || field === undefined) {
    return [
      `${at}.${ref} must be the key of one of the event's fields, the string field that holds ${what}`,
    ]
  }
  return [`${at}.${ref} names the field "${value}", which must be of type string`]
}

function eventProblems(events: unknown): string[] {
  if (events === undefined) return []
  if (!Array.isArray(events)) return ['events must be a list']
  const problems: string[] = []
  if (events.length > MAX_EVENTS) problems.push(`events has more than ${MAX_EVENTS} entries`)
  const names = new Set<string>()
  events.forEach((event: unknown, i) => {
    const at = `events[${i}]`
    if (!isObject(event)) {
      problems.push(`${at} must be an object`)
      return
    }
    for (const key of unknownKeys(event, EVENT_KEYS)) {
      problems.push(`${at}.${key} is not a known field`)
    }
    problems.push(...nameProblems(event.name, at, names))
    problems.push(...labelProblems(event.label, at))
    problems.push(...descriptionProblems(event.description, at, false))
    problems.push(...fieldProblems(event.fields, `${at}.fields`, false))
    problems.push(...eventFieldRefProblems(event, at, 'customer'))
    problems.push(...eventFieldRefProblems(event, at, 'recordedBy'))
  })
  return problems
}

function callerProblems(callers: unknown, at: string): string[] {
  if (callers === undefined) return []
  if (!Array.isArray(callers) || callers.length === 0) {
    return [`${at}.callers must list at least one of ${ACTION_CALLERS.join(', ')}`]
  }
  const problems: string[] = []
  for (const caller of callers as unknown[]) {
    if ((RESERVED_ACTION_CALLERS as readonly unknown[]).includes(caller)) {
      problems.push(`${at}.callers: "${String(caller)}" is reserved and not available yet`)
    } else if (!(ACTION_CALLERS as readonly unknown[]).includes(caller)) {
      problems.push(`${at}.callers must list only ${ACTION_CALLERS.join(', ')}`)
    }
  }
  if (new Set(callers).size !== callers.length) {
    problems.push(`${at}.callers lists a caller twice`)
  }
  return problems
}

function permissionProblems(
  action: Record<string, unknown>,
  at: string,
  declared: unknown,
): string[] {
  const permission = action.permission
  if (permission === undefined) return []
  if (typeof permission !== 'string' || permission.length === 0) {
    return [`${at}.permission must be the id of one of the app's permissions`]
  }
  // A `permissions` that is not a list is a problem of its own, reported on deploy.
  if (declared !== undefined && !Array.isArray(declared)) return []
  // A file without `permissions` declares none, so no id can be named.
  const entries: unknown[] = Array.isArray(declared) ? declared : []
  const ids = entries.map((entry) => (isObject(entry) ? entry.id : undefined))
  if (ids.includes(permission)) return []
  const name = typeof action.name === 'string' ? `action "${action.name}"` : 'the action'
  return [
    `${at}.permission: ${name} names the permission "${permission}", which is not an id under permissions; declare it there or remove it from the action`,
  ]
}

function emitsProblems(emits: unknown, at: string, events: unknown): string[] {
  if (emits === undefined) return []
  if (!Array.isArray(emits) || emits.length === 0) {
    return [`${at}.emits must be a list of one or more of the app's event names`]
  }
  const declared = new Set(
    Array.isArray(events)
      ? events.flatMap((event: unknown) =>
          isObject(event) && typeof event.name === 'string' ? [event.name] : [],
        )
      : [],
  )
  const problems: string[] = []
  const seen = new Set<string>()
  for (const name of emits) {
    if (typeof name !== 'string' || !declared.has(name)) {
      problems.push(
        `${at}.emits names "${String(name)}", which is not one of the events under events; declare it there or remove it`,
      )
    } else if (seen.has(name)) {
      problems.push(`${at}.emits lists "${name}" twice`)
    }
    if (typeof name === 'string') seen.add(name)
  }
  return problems
}

function actionProblems(
  actions: unknown,
  declaredPermissions: unknown,
  declaredEvents?: unknown,
): string[] {
  if (actions === undefined) return []
  if (!Array.isArray(actions)) return ['actions must be a list']
  const problems: string[] = []
  if (actions.length > MAX_ACTIONS) problems.push(`actions has more than ${MAX_ACTIONS} entries`)
  const names = new Set<string>()
  actions.forEach((action: unknown, i) => {
    const at = `actions[${i}]`
    if (!isObject(action)) {
      problems.push(`${at} must be an object`)
      return
    }
    for (const key of unknownKeys(action, ACTION_KEYS)) {
      problems.push(`${at}.${key} is not a known field`)
    }
    problems.push(...nameProblems(action.name, at, names))
    problems.push(...labelProblems(action.label, at))
    problems.push(...descriptionProblems(action.description, at, true))
    if (!ACTION_EFFECTS.includes(action.effect as ActionEffect)) {
      problems.push(`${at}.effect must be "read" or "write"`)
    }
    problems.push(...callerProblems(action.callers, at))
    problems.push(...permissionProblems(action, at, declaredPermissions))
    problems.push(...fieldProblems(action.input, `${at}.input`, true))
    problems.push(...fieldProblems(action.output, `${at}.output`, false))
    problems.push(...emitsProblems(action.emits, at, declaredEvents))
  })
  return problems
}

function actionsPathProblems(actionsPath: unknown): string[] {
  if (actionsPath === undefined) return []
  if (
    typeof actionsPath !== 'string' ||
    actionsPath.length > MAX_ACTIONS_PATH_CHARS ||
    !ACTIONS_PATH_PATTERN.test(actionsPath)
  ) {
    return [
      `actionsPath must be a path of plain segments (letters, digits, - and _, at most ${MAX_ACTIONS_PATH_CHARS} characters, no trailing /), such as ${DEFAULT_ACTIONS_PATH}`,
    ]
  }
  if (`${actionsPath}/`.startsWith(RESERVED_PATH_PREFIX)) {
    return [`actionsPath may not be under ${RESERVED_PATH_PREFIX}, which belongs to the platform`]
  }
  return []
}

/**
 * What is wrong with the `events`, `actions` and `actionsPath` a file states,
 * one line per problem; empty when they are valid or absent.
 */
export function eventActionProblems(config: {
  manifest?: unknown
  events?: unknown
  actions?: unknown
  actionsPath?: unknown
  permissions?: unknown
}): string[] {
  // The first format has no place for these fields: a deploy would leave them out.
  if (config.manifest !== 2 && config.manifest !== 3) {
    return (['events', 'actions', 'actionsPath'] as const)
      .filter((field) => config[field] !== undefined)
      .map((field) => `${field} needs "manifest": 2`)
  }
  return [
    ...eventProblems(config.events),
    ...actionProblems(config.actions, config.permissions, config.events),
    ...actionsPathProblems(config.actionsPath),
  ]
}
