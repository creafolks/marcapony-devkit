export interface Reservation {
  id: string
  customerId: string | null
  requestedDate: string
  requestedTime: string
  duration: number | null
  status: string | number
  notes: string | null
  orderId: string | null
  approvedAt: string | null
  rejectedAt: string | null
  createdAt: string | null
  updatedAt: string | null
  customerName: string | null
  customerEmail: string | null
  customerPhone: string | null
  productName: string | null
}

export type ReservationStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'completed'

export interface AvailabilityBlock {
  id: string
  blockType: string
  title: string | null
  startDate: string
  endDate: string | null
  startTime: string
  endTime: string
  isFullDay: boolean
  recurrenceDays: number[] | null
  createdAt: string
}

/** Query for `availability.list()`. Both dates `YYYY-MM-DD`, at most 31 days apart (both included). */
export interface AvailabilityQuery {
  from: string
  to: string
  /**
   * Reads one person's grid when the account books per person. Booking that
   * person is not available to apps yet: `reservations.create` takes no resource.
   */
  bookableResourceId?: string
}

/** One bookable time. `available: false` means taken, blocked or past: never why, never by whom. */
export interface AvailabilitySlot {
  /** HH:mm, wall-clock in `Availability.timezone`. */
  time: string
  available: boolean
}

export interface AvailabilityDay {
  /** YYYY-MM-DD */
  date: string
  /** False (with no slots) when nothing is bookable: closed, before `today`, or every time taken. */
  isOpen: boolean
  slots: AvailabilitySlot[]
}

/** Open and taken booking times, without anything about the bookings behind them. */
export interface Availability {
  timezone: string
  /** The business's local date, YYYY-MM-DD. */
  today: string
  /** Minutes per slot. */
  slotDuration: number
  isFullDay: boolean
  bookableResourceId: string | null
  days: AvailabilityDay[]
}

export interface CreateReservationInput {
  customerId?: string
  customerName: string
  customerEmail: string
  customerPhone?: string
  /** YYYY-MM-DD */
  requestedDate: string
  /** HH:mm */
  requestedTime: string
  /** Minutes, 15–480 */
  duration?: number
  notes?: string
  customFields?: Array<{ key: string; label: string; value: string }>
  /**
   * 'slots' (default) books on the account's availability grid — the time
   * must be a generated slot inside working hours. 'free' books an arbitrary
   * wall-clock time (a transfer leaves when the flight lands, not on a
   * 15-minute grid); the merchant's availability blocks and busy calendar
   * events still apply.
   */
  timeMode?: 'slots' | 'free'
  /**
   * 'single' (default) rejects a second booking overlapping the same time.
   * 'unlimited' allows simultaneous bookings (five cars can leave at 14:30).
   */
  capacityMode?: 'single' | 'unlimited'
}

export interface UpdateReservationStatusInput {
  status: 'approved' | 'rejected' | 'cancelled' | 'completed'
  rejectionReason?: string
}

/**
 * What `reservations.create` answers with. A booking made through an app that
 * is not account-wide answers with these fields only, so they are all an app
 * can rely on; read the full record with `reservations.get` when the key may.
 */
export interface CreatedReservation {
  id: string
  status: ReservationStatus
  /** YYYY-MM-DD */
  requestedDate: string
  /** HH:mm */
  requestedTime: string
  /** Minutes. */
  duration: number | null
  createdAt: string | null
}

/** What `reservations.updateStatus` answers with. */
export interface ReservationStatusChange {
  id: string
  status: ReservationStatus
  requestedDate: string
  requestedTime: string
  updatedAt: string
  /** Present when the change released a paid deposit: refunded, or waiting for a manual refund. */
  depositRefund?: 'refunded' | 'needs_refund'
}
