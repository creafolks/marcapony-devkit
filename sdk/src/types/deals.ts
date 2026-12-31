import type { CustomerQuoteStatus } from './quotes.js'

/** One product line of a new request. It carries no price: the team answers with a quote. */
export interface CreateCustomerRequestItem {
  /** A published product of the business. */
  productId: string
  /** One of that product's active variants. */
  variantId?: string | null
  /** A whole number from 1 to 100,000. */
  quantity: number
  /** At most 1,000 characters. */
  note?: string | null
}

/**
 * What `me.deals.create` sends. Any other field, such as a price, a title or
 * a customer, is refused with a `ValidationError`.
 */
export interface CreateCustomerRequestInput {
  /** 1 to 50 lines. */
  items: CreateCustomerRequestItem[]
  /** What the customer wrote to the business; at most 2,000 characters. */
  note?: string | null
  /** YYYY-MM-DD: when the customer needs it. */
  expectedDate?: string | null
  /** The key of the pipeline the request goes to; the business's default one when left out. */
  pipelineKey?: string | null
}

/** One line of a request, with the names as they were when it was sent. */
export interface CustomerRequestItem {
  position: number
  productId: string | null
  productVariantId: string | null
  name: string
  variantLabel: string | null
  quantity: number
  note: string | null
}

/** A request of the signed-in customer (`me.deals`), as the customer may see it. */
export interface CustomerRequest {
  id: string
  /** The stage's name for customers, or null when the business shows none for it. */
  stageLabel: string | null
  createdAt: string
  updatedAt: string
  /** YYYY-MM-DD */
  expectedDate: string | null
  /** Null unless this customer sent the request through an app. */
  note: string | null
  /** Empty unless this customer sent the request through an app. */
  items: CustomerRequestItem[]
  /**
   * The quotes sent for this request; read one with `me.quotes.get`. Null when
   * the app or the customer may not read quotes (`quotes:read`,
   * `quotes.own.read`).
   */
  quotes: { id: string; status: CustomerQuoteStatus }[] | null
}

/**
 * What `me.deals.create` answers with. In test mode every field is there too,
 * with a `test_` id and `simulated: true`: the input was checked and nothing
 * was saved, so reading that id answers 404.
 */
export type CreatedCustomerRequest = CustomerRequest & {
  simulated?: true
  /** The `deals:write` scope still waits for the owner's approval (test mode only). */
  scopePending?: true
}
