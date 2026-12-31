/**
 * Where a quote stands for the customer:
 * - `sent`, `viewed`: open, waiting for the customer's answer
 * - `accepted`: the customer accepted it
 * - `converted`: accepted, and the business turned it into an order
 * - `declined`: the customer declined it
 * - `expired`: `validUntil` passed before it was accepted
 * - `superseded`: the business is replacing it, or replaced it, with a new revision
 * - `cancelled`: the business withdrew it
 *
 * A draft is never returned.
 */
export type CustomerQuoteStatus =
  | 'sent'
  | 'viewed'
  | 'accepted'
  | 'converted'
  | 'declined'
  | 'expired'
  | 'superseded'
  | 'cancelled'

/**
 * `waiting`: the customer can pay now, in the portal. `none`: there is nothing
 * to pay at the moment.
 */
export type CustomerQuotePayment = 'none' | 'waiting' | 'paid' | 'refunded'

/** A quote sent to the signed-in customer (`me.quotes`). */
export interface CustomerQuote {
  id: string
  kind: 'quote' | 'proforma'
  /** The number printed on the quote, or null when it has none. */
  number: string | null
  revision: number
  status: CustomerQuoteStatus
  currency: string
  total: number
  sentAt: string | null
  validUntil: string | null
  acceptedAt: string | null
  /** The customer's request it answers (`me.deals.get`), or null. */
  dealId: string | null
  /** The quote is `superseded` and the business is still preparing the new revision. */
  revisionPending: boolean
  payment: CustomerQuotePayment
  /**
   * The quote's page in the customer portal, as a path (`/quotes/<id>`). The
   * customer reviews, accepts and pays there, signed in.
   */
  portalPath: string
}

export interface CustomerQuoteItem {
  position: number
  name: string
  description: string | null
  variantLabel: string | null
  unitPrice: number
  quantity: number
  lineTotal: number
}

/** One quote with its lines and totals (`me.quotes.get`). */
export interface CustomerQuoteDetail extends CustomerQuote {
  /** Empty once the quote is `expired`, `declined`, `cancelled` or `superseded`. */
  items: CustomerQuoteItem[]
  subtotal: number
  discountAmount: number
  /** 0 when the business does not show tax on its quotes. */
  taxAmount: number
  shippingAmount: number
  /** The newest revision sent in place of a `superseded` quote, or null. */
  replacedById: string | null
}

/** Filters of `me.quotes.list`; they only narrow the customer's own list. */
export interface ListCustomerQuotesParams {
  page?: number
  perPage?: number
  status?: CustomerQuoteStatus
}
