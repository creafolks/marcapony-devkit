/**
 * Local checks for `signIn` and `signInScreen` in `marcapony.json`, so a
 * mistake is reported before the build. The platform checks the same rules
 * again at deploy and is the one that decides.
 */

export const SIGN_IN_MODES = ['required', 'optional'] as const
export const SIGN_IN_LAYOUTS = ['centered', 'split-left', 'split-right'] as const
export const SIGN_IN_BACKGROUND_TYPES = ['none', 'solid', 'gradient', 'image'] as const
export const SIGN_IN_TITLE_MAX = 60
export const SIGN_IN_TEXT_MAX = 300

/** A line of text, or one per language (`{ "en": "...", "tr": "..." }`). */
export type LocalizedText = string | Record<string, string>

export interface SignInScreenDeclaration {
  title?: LocalizedText
  text?: LocalizedText
  /** A path in the app's public files, such as `/logo.svg`. */
  logo?: string
  layout?: (typeof SIGN_IN_LAYOUTS)[number]
  background?: {
    type: (typeof SIGN_IN_BACKGROUND_TYPES)[number]
    /** Colours as three channels, such as `"126 34 206"`. */
    from?: string
    to?: string
    angle?: number
    /** A path in the app's public files, such as `/sign-in.jpg`. */
    image?: string
    /** How dark the layer over the image is, 0 to 100. */
    overlay?: number
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/
const COLOUR = /^\d{1,3} \d{1,3} \d{1,3}$/
const SCREEN_KEYS = new Set(['title', 'text', 'logo', 'layout', 'background'])
const BACKGROUND_KEYS = new Set(['type', 'from', 'to', 'angle', 'image', 'overlay'])

function isPublicPath(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length >= 2 &&
    value.length <= 300 &&
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.includes('\\') &&
    !value.includes('..') &&
    !/[?#\s]/.test(value) &&
    !value.startsWith('/_marcapony/')
  )
}

function isColour(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    COLOUR.test(value) &&
    value.split(' ').every((channel) => Number(channel) <= 255)
  )
}

function isWholeNumber(value: unknown, max: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
}

function textProblems(field: string, value: unknown, max: number): string[] {
  if (value === undefined) return []
  if (typeof value === 'string') {
    return value.length === 0 || value.length > max
      ? [`signInScreen.${field} is 1 to ${max} characters`]
      : []
  }
  if (!isObject(value)) {
    return [`signInScreen.${field} is a text or one text per language`]
  }
  const problems: string[] = []
  if (Object.keys(value).length === 0) {
    problems.push(`signInScreen.${field} names at least one language`)
  }
  for (const [locale, text] of Object.entries(value)) {
    if (!LOCALE.test(locale)) {
      problems.push(`signInScreen.${field}: "${locale}" is not a language code such as "en"`)
    } else if (typeof text !== 'string') {
      problems.push(`signInScreen.${field}.${locale} is a text`)
    } else if (text.length === 0 || text.length > max) {
      problems.push(`signInScreen.${field}.${locale} is 1 to ${max} characters`)
    }
  }
  return problems
}

function placementProblem(field: string, placement: unknown): string {
  return placement === 'dashboard'
    ? `${field} does not apply to "placement": "dashboard": the team signs in to the dashboard`
    : `${field} needs "placement": "portal"`
}

/** Every problem with the sign-in fields the file states; empty when there is none. */
export function signInProblems(config: {
  manifest?: unknown
  placement?: unknown
  signIn?: unknown
  signInScreen?: unknown
}): string[] {
  const problems: string[] = []
  const { placement, signIn, signInScreen } = config

  // The first format has no place for these fields: a deploy would leave them out.
  if (config.manifest !== 2 && config.manifest !== 3) {
    if (signIn !== undefined) problems.push('signIn needs "manifest": 2')
    if (signInScreen !== undefined) problems.push('signInScreen needs "manifest": 2')
    if (problems.length > 0) return problems
  }

  if (signIn !== undefined) {
    if (!(SIGN_IN_MODES as readonly unknown[]).includes(signIn)) {
      problems.push('signIn is "required" or "optional"')
    }
    // Only a placement the file states can be checked here; an omitted one is
    // the stored value, which the platform checks.
    if (placement !== undefined && placement !== 'portal') {
      problems.push(placementProblem('signIn', placement))
    }
  }

  if (signInScreen === undefined) return problems
  if (placement !== undefined && placement !== 'portal') {
    problems.push(placementProblem('signInScreen', placement))
  }
  if (!isObject(signInScreen)) {
    problems.push('signInScreen is an object')
    return problems
  }
  for (const key of Object.keys(signInScreen)) {
    if (!SCREEN_KEYS.has(key)) problems.push(`signInScreen.${key} is not a known field`)
  }
  problems.push(...textProblems('title', signInScreen.title, SIGN_IN_TITLE_MAX))
  problems.push(...textProblems('text', signInScreen.text, SIGN_IN_TEXT_MAX))
  if (signInScreen.logo !== undefined && !isPublicPath(signInScreen.logo)) {
    problems.push('signInScreen.logo is a path in the public files that starts with "/"')
  }
  if (
    signInScreen.layout !== undefined &&
    !(SIGN_IN_LAYOUTS as readonly unknown[]).includes(signInScreen.layout)
  ) {
    problems.push(`signInScreen.layout is one of: ${SIGN_IN_LAYOUTS.join(', ')}`)
  }

  const { background } = signInScreen
  if (background === undefined) return problems
  if (!isObject(background)) {
    problems.push('signInScreen.background is an object')
    return problems
  }
  for (const key of Object.keys(background)) {
    if (!BACKGROUND_KEYS.has(key)) {
      problems.push(`signInScreen.background.${key} is not a known field`)
    }
  }
  if (!(SIGN_IN_BACKGROUND_TYPES as readonly unknown[]).includes(background.type)) {
    problems.push(`signInScreen.background.type is one of: ${SIGN_IN_BACKGROUND_TYPES.join(', ')}`)
  }
  if (background.image !== undefined && !isPublicPath(background.image)) {
    problems.push(
      'signInScreen.background.image is a path in the public files that starts with "/"',
    )
  }
  if (background.type === 'image' && background.image === undefined) {
    problems.push('signInScreen.background.image is needed for the type "image"')
  }
  for (const field of ['from', 'to'] as const) {
    if (background[field] !== undefined && !isColour(background[field])) {
      problems.push(
        `signInScreen.background.${field} is a colour as three channels, such as "126 34 206"`,
      )
    }
  }
  if (background.overlay !== undefined && !isWholeNumber(background.overlay, 100)) {
    problems.push('signInScreen.background.overlay is a whole number from 0 to 100')
  }
  if (background.angle !== undefined && !isWholeNumber(background.angle, 360)) {
    problems.push('signInScreen.background.angle is a whole number from 0 to 360')
  }
  return problems
}
