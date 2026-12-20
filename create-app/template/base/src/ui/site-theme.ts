import type { SiteTheme } from 'marcapony-sdk'
import { api } from './api'

/**
 * Follow the business's website theme when the app is NOT inside the customer
 * portal (inside it, connectHost().applyTheme() in main.tsx applies the
 * portal's theme instead).
 *
 * The server reads the theme with the app key (`/api/site-theme`, which needs
 * the `site:read` scope) and this writes it onto the same CSS variables
 * `styles.css` reads. Without the scope, or locally without a key, the answer
 * is null and the defaults in `styles.css` stay. Every value is checked before
 * it reaches a style.
 */

const COLORS: ReadonlyArray<readonly [keyof SiteTheme['light'], string]> = [
  ['background', '--background'],
  ['foreground', '--foreground'],
  ['card', '--card'],
  ['primary', '--primary'],
  ['primaryForeground', '--primary-foreground'],
  ['muted', '--muted'],
  ['mutedForeground', '--muted-foreground'],
  ['destructive', '--destructive'],
  ['border', '--border'],
  ['ring', '--ring'],
]

const RGB = /^rgb\((\d{1,3} \d{1,3} \d{1,3})\)$/
const RADIUS = /^\d+(\.\d+)?(rem|px|em)$/
const FAMILY = /^[\w\s-]{1,80}$/
const GOOGLE_FONTS = 'https://fonts.googleapis.com/css2?'

export function applySiteTheme(
  theme: SiteTheme,
  root: HTMLElement = document.documentElement,
): void {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  // A theme with a dark palette follows the visitor; one without keeps its own look.
  const dark = theme.dark ? prefersDark : theme.defaultAppearance === 'dark'
  const palette = (dark ? theme.dark : null) ?? theme.light

  for (const [key, variable] of COLORS) {
    // styles.css reads `r g b` triplets, the form the portal's theme uses too.
    const value = palette[key]
    const triplet = value ? RGB.exec(value)?.[1] : undefined
    if (triplet) root.style.setProperty(variable, triplet)
  }
  if (theme.radius && RADIUS.test(theme.radius)) root.style.setProperty('--radius', theme.radius)

  const body = theme.fonts.body
  if (body && FAMILY.test(body)) {
    const url = theme.fontStylesheetUrl
    if (url?.startsWith(GOOGLE_FONTS)) {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = url
      document.head.append(link)
    }
    root.style.setProperty('--font-sans', `"${body}", ui-sans-serif, system-ui, sans-serif`)
  }

  root.dataset.appearance = dark ? 'dark' : 'light'
  root.style.colorScheme = dark ? 'dark' : 'light'
}

export function followSiteTheme(): void {
  if (window.parent !== window) return
  api<SiteTheme | null>('api/site-theme')
    .then((theme) => {
      if (theme) applySiteTheme(theme)
    })
    .catch(() => {})
}
