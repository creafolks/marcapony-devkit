import type { PaymentLinkStatus } from './payments.js'
import type { Reservation, ReservationStatus } from './reservations.js'

/** A reservation of the signed-in customer (`me.reservations`), with the deposit state. */
export interface OwnReservation extends Reservation {
  depositAmount: number | null
  depositCurrency: string | null
  depositStatus: 'pending' | 'paid' | 'refunded' | 'forfeited' | 'needs_refund' | 'released' | null
  depositRefundCutoffHours: number | null
  depositPaidAt: string | null
}

/** Filters of `me.reservations.list`; they only narrow the customer's own list. */
export interface ListOwnReservationsParams {
  page?: number
  perPage?: number
  status?: ReservationStatus
  /** YYYY-MM-DD, inclusive. */
  from?: string
  /** YYYY-MM-DD, inclusive. */
  to?: string
}

/**
 * A short-lived pass for the signed-in customer to show as a QR code at the
 * till (`me.customerPass.issue`). The token is opaque: it names no one to a
 * camera. Fetch the next one after `refreshAfter`; it stops working at
 * `expiresAt`.
 */
export interface CustomerPass {
  token: string
  expiresAt: string
  refreshAfter: string
}

/** The customer a pass names, for a staff member (`staff.customerPass.verify`). */
export interface VerifiedCustomerPass {
  customerId: string
  name: string | null
  /** Store it with a reward redemption so one pass redeems once. */
  passId: string
  issuedAt: string
  expiresAt: string
}

/** The signed-in customer's own record (`me.profile.get`). */
export interface MeProfile {
  id: string
  name: string
  email: string
  /** The customer's portal username, or null when they have none. */
  username: string | null
  phone: string | null
  address: string | null
  createdAt: string
}

/** A payment link addressed to the signed-in customer (`me.paymentLinks`). */
export interface OwnPaymentLink {
  id: string
  linkId: string
  title: string
  description: string | null
  amount: number
  currency: string
  lineItems: unknown[]
  status: PaymentLinkStatus
  expiresAt: string | null
  discountAmount: number | null
  orderId: string | null
  createdAt: string
  paidAt: string | null
  cancelledAt: string | null
}

/** A form the signed-in customer sent: metadata only, never the answers. */
export interface OwnFormSubmission {
  id: string
  formId: string
  formName: string | null
  submittedAt: string
}

export interface CreateOwnReservationInput {
  requestedDate: string
  requestedTime: string
  duration?: number
  notes?: string
  customFields?: { key: string; label: string; value: string }[]
}

/**
 * A customer a staff search found: enough to pick the right person, never
 * their whole phone number or e-mail address.
 */
export interface StaffCustomerMatch {
  id: string
  name: string | null
  /** The last four digits of the phone number, or null. */
  phoneHint: string | null
  /** The first letter and the domain of the e-mail address (`a***@example.com`), or null. */
  emailHint: string | null
}
