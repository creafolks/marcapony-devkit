import type { RequestOptions } from './common.js'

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

/** One opening range, both ends HH:MM wall-clock in `Availability.timezone`. */
export interface OpeningRange {
  open: string
  close: string
}

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

/**
 * The weekly opening hours: for each weekday, `null` when closed or the
 * opening ranges in order (more than one when the day is split, for a lunch
 * break). Opening hours only; bookings, blocked times and holidays are not in
 * it, so a day can be open here and still have no free time in `days`.
 */
export type WeeklyHours = Record<Weekday, OpeningRange[] | null>

/** Open and taken booking times, without anything about the bookings behind them. */
export interface Availability {
  timezone: string
  /** The business's local date, YYYY-MM-DD. */
  today: string
  /** Minutes per slot. */
  slotDuration: number
  isFullDay: boolean
  bookableResourceId: string | null
  /**
   * The business's weekly opening hours, from the same schedule as `days`
   * (the given resource's when `bookableResourceId` is set). Use it to show
   * "open Mon–Fri 10:00–18:00, Sat 10:00–14:00" instead of hard-coding hours.
   * On a booking invite's `availability` they are the hours of the calendar
   * the invite books into (the invited person's own when it names one), even
   * though `bookableResourceId` is null there. Absent from a platform that
   * does not send it yet.
   */
  weeklyHours?: WeeklyHours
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

/** Query for `reservationInvites.get()`. Both dates `YYYY-MM-DD`; the answer covers at most 31 days. */
export interface ReservationInviteQuery {
  from?: string
  to?: string
}

/** The time picked through an invite, and whether it can still be moved with the same link. */
export interface ReservationInviteBooking {
  /** YYYY-MM-DD */
  date: string
  /** HH:mm */
  time: string
  canChange: boolean
}

/**
 * What the holder of an invite link may see: the meeting the business set up
 * and the times that are open for it. Nothing else about the customer, the
 * business's calendar or other bookings is returned.
 */
export interface ReservationInvite {
  /** `cancelled`: a time was picked, and that booking no longer stands. */
  status: 'pending' | 'booked' | 'cancelled'
  /** The customer's first name, for a greeting. */
  greetingName: string
  businessName: string
  topic: string
  /** Minutes. */
  durationMinutes: number
  /** The language the business chose for the page, or null for the site default. */
  locale: string | null
  /** The dates a time may be picked from, both included. */
  window: { from: string; to: string }
  booking: ReservationInviteBooking | null
  /**
   * The open and taken times for the asked dates, cut to `window`. Null when
   * no time can be picked: the booking can no longer be moved, or the window
   * is over.
   */
  availability: Availability | null
  /**
   * Whether a booking needs the code e-mailed to the customer first. Undefined
   * from a platform that does not send it yet: treat that as not required.
   */
  verification?: ReservationInviteVerification
}

/**
 * The business can ask that whoever opens an invite link proves it reaches the
 * customer's e-mail before a time is booked or moved. While `required` is
 * true, ask for a code with `reservationInvites.requestCode()`, check what the
 * customer types with `checkCode()`, and send the proof with `book()`.
 */
export interface ReservationInviteVerification {
  required: boolean
  /**
   * The address the code goes to, masked (`f•••@c•••.com`), to show the
   * customer where to look; never the address itself. Null when no code is
   * required, or when the customer has no e-mail address on record.
   */
  sentTo: string | null
}

/** The answer of `reservationInvites.requestCode()`: a code is on its way. */
export interface ReservationInviteCodeSent {
  /** The masked address the code was sent to. In test mode, the app's test recipients get it instead. */
  sentTo: string
  /** Seconds the code stays valid (600). */
  expiresInSeconds: number
  /** Seconds before another code can be asked for (60). */
  resendAfterSeconds: number
}

/** The answer of `reservationInvites.checkCode()` when the code is right. */
export interface ReservationInviteProof {
  /**
   * Send it with `book()`. It books and moves this invite, through this link,
   * until it runs out. Treat it like the token: keep it on your server and
   * never log it. A proof got in test mode only books simulated.
   */
  proof: string
  /** Seconds the proof stays valid (1800). */
  expiresInSeconds: number
}

/** Options of `reservationInvites.book()`. */
export interface BookReservationInviteOptions extends RequestOptions {
  /** The proof `checkCode()` returned; needed while `verification.required` is true. */
  proof?: string
}

export interface BookReservationInviteInput {
  /** YYYY-MM-DD */
  date: string
  /** HH:mm, one of the times `availability` offers. */
  time: string
}

/** The invite after a pick. `simulated: true` in test mode: nothing was booked. */
export type BookedReservationInvite = ReservationInvite & { simulated?: true }
