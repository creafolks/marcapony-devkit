/**
 * `settings` in `marcapony.json`: what an account fills in when it installs
 * the app from the Hub. Each setting becomes an environment value, read as
 * `env.NAME`. A setting with a `source` is linked to an account value: with
 * nothing stored, the app reads the account's value itself at runtime, so the
 * setting only overrides it. Checked here with the platform's rules so a
 * mistake is reported before the build; the platform checks again on deploy.
 */

/**
 * `select` and `toggle` are the first names; `dropdown` and `checkbox`
 * (without options) are the custom code names for the same controls.
 */
export const SETTING_TYPES = [
  'text',
  'textarea',
  'number',
  'toggle',
  'select',
  'color',
  'url',
  'secret',
  'dropdown',
  'radio',
  'checkbox',
  'image',
  'datetime',
  'icon',
] as const
export type SettingType = (typeof SETTING_TYPES)[number]

export const DATETIME_MODES = ['date', 'time', 'datetime'] as const

/** The account values a setting can be linked to, and the types each fits. */
type SourceRule = { types: readonly SettingType[]; localized: boolean }
export const SETTING_SOURCES: Record<string, SourceRule> = {
  'business.name': { types: ['text'], localized: false },
  'business.siteUrl': { types: ['url'], localized: true },
  'business.logo': { types: ['url', 'image'], localized: false },
  'business.summary': { types: ['text', 'textarea'], localized: true },
  'theme.primary': { types: ['color'], localized: false },
  'theme.appearance': { types: ['select', 'dropdown', 'radio'], localized: false },
  'theme.headingFont': { types: ['text'], localized: false },
  'theme.bodyFont': { types: ['text'], localized: false },
}

export const MAX_SETTINGS = 30
const NAME = /^[A-Z][A-Z0-9_]{0,63}$/
const SOURCE_LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/
const ICON = /^[a-z0-9-]+:[a-z0-9-]+$/
const TEXT_MAX = 500
const TEXTAREA_MAX = 5000
const KNOWN_KEYS = new Set([
  'name',
  'type',
  'label',
  'help',
  'required',
  'default',
  'options',
  'source',
  'sourceLocale',
  'datetimeMode',
])
const OPTION_TYPES = new Set<string>(['select', 'dropdown', 'radio', 'checkbox'])
const OPTIONS_REQUIRED = new Set<string>(['select', 'dropdown', 'radio'])

type Entry = Record<string, unknown>

function isObject(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function localizedProblems(value: unknown, at: string, max: number): string[] {
  if (!isObject(value)) return [`${at} is an object with "tr" (and optionally "en")`]
  const problems: string[] = []
  for (const key of Object.keys(value)) {
    if (key !== 'tr' && key !== 'en') problems.push(`${at}.${key} is not a known language`)
  }
  for (const key of ['tr', 'en']) {
    const text = value[key]
    if (text === undefined && key === 'en') continue
    if (typeof text !== 'string' || text.trim() === '' || text.length > max) {
      problems.push(`${at}.${key} is text of 1 to ${max} characters`)
    }
  }
  return problems
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/
const DATETIME =
  /^(\d{4}-\d{2}-\d{2})T(([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?)(Z|[+-]([01]\d|2[0-3]):[0-5]\d)?$/

function isCalendarDate(value: string): boolean {
  const match = DATE.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

function isUrl(value: string, protocols: readonly string[]): boolean {
  if (value.length > TEXT_MAX) return false
  try {
    return protocols.includes(new URL(value).protocol)
  } catch {
    return false
  }
}

/** Why a value does not fit its setting, or null when it does; as the platform checks it. */
export function settingValueProblem(setting: Entry, value: string): string | null {
  const options = Array.isArray(setting.options)
    ? setting.options.filter(isObject).map((option) => option.value)
    : null
  switch (setting.type) {
    case 'text':
      return value.length > TEXT_MAX ? `is at most ${TEXT_MAX} characters` : null
    case 'textarea':
      return value.length > TEXTAREA_MAX ? `is at most ${TEXTAREA_MAX} characters` : null
    case 'number':
      return value.trim() !== '' && Number.isFinite(Number(value)) ? null : 'is a number'
    case 'toggle':
      return value === 'true' || value === 'false' ? null : 'is true or false'
    case 'select':
    case 'dropdown':
    case 'radio':
      return options?.includes(value) ? null : 'is one of the options'
    case 'checkbox': {
      if (!options) return value === 'true' || value === 'false' ? null : 'is true or false'
      if (value === '') return null
      let last = -1
      for (const choice of value.split(',')) {
        const at = options.indexOf(choice)
        if (at <= last) {
          return 'lists chosen option values, comma separated, once each, in the order the options are declared'
        }
        last = at
      }
      return null
    }
    case 'color':
      return /^#[0-9a-fA-F]{6}$/.test(value) ? null : 'is a color such as #1a2b3c'
    case 'url':
      return isUrl(value, ['https:', 'http:']) ? null : 'is an address starting with https://'
    case 'image':
      return isUrl(value, ['https:']) ? null : 'is an image address starting with https://'
    case 'icon':
      return value.length <= 100 && ICON.test(value)
        ? null
        : 'is an icon name such as lucide:calendar'
    case 'datetime': {
      const mode = setting.datetimeMode ?? 'datetime'
      if (mode === 'date') return isCalendarDate(value) ? null : 'is a date such as 2026-12-31'
      if (mode === 'time') return TIME.test(value) ? null : 'is a time such as 14:30'
      const day = DATETIME.exec(value)?.[1]
      return day && isCalendarDate(day) ? null : 'is a date and time such as 2026-12-31T14:30'
    }
    default:
      return null
  }
}

function optionProblems(setting: Entry, at: string): string[] {
  const { type, options } = setting
  if (options === undefined) {
    return typeof type === 'string' && OPTIONS_REQUIRED.has(type)
      ? [`${at}: a ${type} setting lists its options`]
      : []
  }
  if (typeof type === 'string' && !OPTION_TYPES.has(type)) {
    return [`${at}.options: only a select, dropdown, radio or checkbox setting has options`]
  }
  if (!Array.isArray(options) || options.length === 0 || options.length > 50) {
    return [`${at}.options is a list of 1 to 50 options`]
  }
  const problems: string[] = []
  const values = new Set<unknown>()
  options.forEach((option, index) => {
    const here = `${at}.options[${index}]`
    if (!isObject(option)) {
      problems.push(`${here} is an object with value and label`)
      return
    }
    for (const key of Object.keys(option)) {
      if (key !== 'value' && key !== 'label') problems.push(`${here}.${key} is not a known field`)
    }
    const { value } = option
    if (typeof value !== 'string' || value.length === 0 || value.length > 100) {
      problems.push(`${here}.value is text of 1 to 100 characters`)
    } else if (type === 'checkbox' && value.includes(',')) {
      problems.push(`${here}.value: a checkbox option value may not contain a comma`)
    }
    // The platform still reads a select with a repeated value, as it always did.
    if (type !== 'select' && values.has(value)) {
      problems.push(`${here}.value repeats another option's value`)
    }
    values.add(value)
    problems.push(...localizedProblems(option.label, `${here}.label`, 120))
  })
  return problems
}

function sourceProblems(setting: Entry, at: string): string[] {
  const problems: string[] = []
  const { source, sourceLocale, type } = setting
  if (source !== undefined) {
    const rule = typeof source === 'string' ? SETTING_SOURCES[source] : undefined
    if (!rule) {
      problems.push(`${at}.source is one of: ${Object.keys(SETTING_SOURCES).join(', ')}`)
    } else {
      if (!rule.types.includes(type as SettingType)) {
        problems.push(`${at}: ${source} fits a setting of type ${rule.types.join(' or ')}`)
      }
      if (source === 'theme.appearance' && Array.isArray(setting.options)) {
        const values = setting.options.filter(isObject).map((option) => option.value)
        if (!values.includes('light') || !values.includes('dark')) {
          problems.push(
            `${at}: a setting linked to theme.appearance has the options light and dark`,
          )
        }
      }
    }
    if (setting.required === true) {
      problems.push(
        `${at}: a linked setting (source) cannot be required; it falls back to the account value`,
      )
    }
    if (setting.default !== undefined) {
      problems.push(
        `${at}: a linked setting (source) has no default; the account value is its default`,
      )
    }
  }
  if (sourceLocale !== undefined) {
    if (typeof sourceLocale !== 'string' || !SOURCE_LOCALE.test(sourceLocale)) {
      problems.push(`${at}.sourceLocale is a language code such as en`)
    } else if (source === undefined) {
      problems.push(`${at}.sourceLocale belongs to a setting with a source`)
    } else if (typeof source === 'string' && SETTING_SOURCES[source]?.localized === false) {
      problems.push(`${at}.sourceLocale: only business.siteUrl and business.summary take one`)
    }
  }
  return problems
}

function settingProblems(setting: unknown, at: string, names: Set<string>, env: Entry): string[] {
  if (!isObject(setting)) return [`${at} is an object`]
  const problems: string[] = []
  for (const key of Object.keys(setting)) {
    if (!KNOWN_KEYS.has(key)) problems.push(`${at}.${key} is not a known field`)
  }
  const { name, type } = setting
  if (typeof name !== 'string' || !NAME.test(name)) {
    problems.push(`${at}.name uses capital letters, digits and underscores, starting with a letter`)
  } else {
    if (name.startsWith('MARCAPONY_') || name === 'ASSETS') {
      problems.push(`${at}.name: MARCAPONY_ names and ASSETS are reserved`)
    }
    if (names.has(name)) problems.push(`${at}.name: ${name} is declared twice`)
    if (Object.hasOwn(env, name)) {
      problems.push(`${at}.name: ${name} is declared in both env and settings; declare it once`)
    }
    names.add(name)
  }
  if (!(SETTING_TYPES as readonly unknown[]).includes(type)) {
    problems.push(`${at}.type is one of: ${SETTING_TYPES.join(', ')}`)
    return problems
  }
  problems.push(...localizedProblems(setting.label, `${at}.label`, 120))
  if (setting.help !== undefined) {
    problems.push(...localizedProblems(setting.help, `${at}.help`, 300))
  }
  if (setting.required !== undefined && typeof setting.required !== 'boolean') {
    problems.push(`${at}.required is true or false`)
  }
  problems.push(...optionProblems(setting, at))
  if (setting.datetimeMode !== undefined) {
    if (type !== 'datetime') {
      problems.push(`${at}.datetimeMode: only a datetime setting has one`)
    } else if (!(DATETIME_MODES as readonly unknown[]).includes(setting.datetimeMode)) {
      problems.push(`${at}.datetimeMode is one of: ${DATETIME_MODES.join(', ')}`)
    }
  }
  problems.push(...sourceProblems(setting, at))
  const fallback = setting.default
  if (fallback !== undefined) {
    if (type === 'secret') {
      problems.push(`${at}.default: a secret setting has no default`)
    } else if (!['string', 'number', 'boolean'].includes(typeof fallback)) {
      problems.push(`${at}.default is text, a number or true/false`)
    } else {
      const problem = settingValueProblem(setting, String(fallback))
      if (problem) problems.push(`${at}.default ${problem}`)
    }
  }
  return problems
}

/** Every problem with the `settings` the file states; empty when there is none. */
export function settingsProblems(config: { settings?: unknown; env?: unknown }): string[] {
  const { settings } = config
  if (settings === undefined) return []
  if (!Array.isArray(settings)) return ['settings is a list']
  if (settings.length > MAX_SETTINGS) return [`settings has at most ${MAX_SETTINGS} entries`]
  const names = new Set<string>()
  const env = isObject(config.env) ? config.env : {}
  return settings.flatMap((setting, index) =>
    settingProblems(setting, `settings[${index}]`, names, env),
  )
}
