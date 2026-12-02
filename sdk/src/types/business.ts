export type BusinessTone = 'friendly' | 'professional' | 'concise'

export interface BusinessContact {
  phone: string | null
  email: string | null
  address: string | null
}

export interface BusinessLink {
  label: string
  url: string
}

export interface BusinessFaq {
  id: string
  question: string
  answer: string
  order: number
  /** Where the entry came from: written by hand, imported, promoted from an unanswered question, or accepted from an AI suggestion. */
  source: 'manual' | 'imported' | 'escalation' | 'ai'
}

/**
 * The business record: what the business is, how it operates, its FAQ,
 * contact details and links. Every text field is resolved for the one locale in
 * `locale`, never merged across locales. A field the owner never wrote is
 * `null` and a section without entries is `[]` or `null`.
 */
export interface BusinessInfo {
  accountId: string
  /** The locale this answer was resolved for. */
  locale: string
  defaultLocale: string | null
  /** The additional locales the site serves; `defaultLocale` is not repeated in it. */
  locales: string[]
  name: string
  /** The headline the owner wants stated, when it differs from `name`. */
  title: string | null
  /** One line on what the business does. */
  summary: string | null
  /** The long-form description. */
  intro: string | null
  description: string | null
  /** The owner's free-text policies and operations: delivery times, cancellation terms and the like. */
  notes: string | null
  /** The brand voice, for copy an app writes on the business's behalf. */
  tone: BusinessTone
  /** The IANA zone the business runs on; read opening hours and booking times in it. */
  timezone: string
  domain: string | null
  siteUrl: string | null
  logoUrl: string | null
  /** Null when the owner filled none of phone, e-mail and address. */
  contact: BusinessContact | null
  social: BusinessLink[]
  faqs: BusinessFaq[]
}
