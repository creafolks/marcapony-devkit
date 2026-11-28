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
    /** How dark the layer over the image is, 0 to 1. */
    overlay?: number
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const LOCALE = /^[a-z]{2}(-[A-Z]{2})?$/
const SCREEN_KEYS = new Set(['title', 'text', 'logo', 'layout', 'background'])
const BACKGROUND_KEYS = new Set(['type', 'from', 'to', 'angle', 'image', 'overlay'])

function isPublicPath(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length <= 500 &&
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.includes('\\') &&
    !value.includes('..')
  )
}

function textProblems(field: string, value: unknown, max: number): string[] {
  if (value === undefined) return []
  if (typeof value === 'string') {
    return value.length > max ? [`signInScreen.${field} is at most ${max} characters`] : []
  }
  if (!isObject(value)) {
    return [`signInScreen.${field} is a text or one text per language`]
  }
  const problems: string[] = []
  for (const [locale, text] of Object.entries(value)) {
    if (!LOCALE.test(locale)) {
      problems.push(`signInScreen.${field}: "${locale}" is not a language code such as "en"`)
    } else if (typeof text !== 'string') {
      problems.push(`signInScreen.${field}.${locale} is a text`)
    } else if (text.length > max) {
      problems.push(`signInScreen.${field}.${locale} is at most ${max} characters`)
    }
  }
  return problems
}

/** Every problem with the sign-in fields the file states; empty when there is none. */
export function signInProblems(config: {
  placement?: unknown
  signIn?: unknown
  signInScreen?: unknown
}): string[] {
  const problems: string[] = []
  const { placement, signIn, signInScreen } = config

  if (signIn !== undefined) {
    if (!(SIGN_IN_MODES as readonly unknown[]).includes(signIn)) {
      problems.push('signIn is "required" or "optional"')
    }
    // Only a placement the file states can be checked here; an omitted one is
    // the stored value, which the platform checks.
    if (placement !== undefined && placement !== 'portal') {
      problems.push('signIn needs "placement": "portal"')
    }
  }

  if (signInScreen === undefined) return problems
  if (placement !== undefined && placement !== 'portal') {
    problems.push('signInScreen needs "placement": "portal"')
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
  if (
    background.overlay !== undefined &&
    (typeof background.overlay !== 'number' || background.overlay < 0 || background.overlay > 1)
  ) {
    problems.push('signInScreen.background.overlay is a number from 0 to 1')
  }
  if (
    background.angle !== undefined &&
    (typeof background.angle !== 'number' || background.angle < 0 || background.angle > 360)
  ) {
    problems.push('signInScreen.background.angle is a number from 0 to 360')
  }
  return problems
}
