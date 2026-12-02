export interface SiteInfo {
  id: string
  name: string
  slug: string
  domain: string
  country: string
  defaultLocale: string
  supportedLocales: string[]
  defaultCurrency: string
}

/** A colour name a site theme answers, matching the portal's `mp:theme` message. */
export type SiteThemeColor =
  | 'background'
  | 'foreground'
  | 'card'
  | 'cardForeground'
  | 'primary'
  | 'primaryForeground'
  | 'secondary'
  | 'secondaryForeground'
  | 'muted'
  | 'mutedForeground'
  | 'accent'
  | 'accentForeground'
  | 'destructive'
  | 'destructiveForeground'
  | 'border'
  | 'input'
  | 'ring'

/**
 * Each colour as a CSS `rgb(R G B)` string. A colour the theme stores in a form
 * that does not parse is left out.
 */
export type SiteThemeColors = Partial<Record<SiteThemeColor, string>>

/** The website's active theme, so an app can look like the business's own site. */
export interface SiteTheme {
  light: SiteThemeColors
  /** Null when the theme has no dark palette. */
  dark: SiteThemeColors | null
  defaultAppearance: 'light' | 'dark'
  /** A CSS length, e.g. `'0.5rem'`. */
  radius: string | null
  /** Font family names as the site uses them. */
  fonts: { heading: string | null; body: string | null }
  /** A Google Fonts css2 URL that loads those families, when they are Google fonts. */
  fontStylesheetUrl: string | null
}

export interface Country {
  code: string
  name: string
  regionCode: string
  currencyCode: string
  currencySymbol: string
  phoneCode: string
  languageCode: string
  localeCode: string
}
