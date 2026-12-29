import { NotFoundError } from '../errors.js'
import { path } from '../path.js'
import { create, get, list, update, type Transport } from '../transport.js'
import type {
  Availability,
  AvailabilityBlock,
  AvailabilityQuery,
  BookedReservationInvite,
  BookReservationInviteInput,
  BookReservationInviteOptions,
  CreatedReservation,
  CreateReservationInput,
  ListParams,
  Page,
  RequestOptions,
  Reservation,
  ReservationInvite,
  ReservationInviteCodeSent,
  ReservationInviteProof,
  ReservationInviteQuery,
  ReservationStatusChange,
  UpdateReservationStatusInput,
  WriteResult,
} from '../types/index.js'

export function reservationsResource(t: Transport) {
  return {
    /** One page of the account's reservations. */
    list: (params?: ListParams): Promise<Page<Reservation>> => list(t, path`/reservations`, params),
    /** One reservation by id. */
    get: (id: string): Promise<Reservation> => get(t, path`/reservations/${id}`),
    /** Books a reservation for a customer (created from name and e-mail when new). */
    create: (
      input: CreateReservationInput,
      options?: RequestOptions,
    ): Promise<WriteResult<CreatedReservation>> => create(t, path`/reservations`, input, options),
    /** Approves, rejects, cancels or completes a reservation. */
    updateStatus: (
      id: string,
      input: UpdateReservationStatusInput,
    ): Promise<WriteResult<ReservationStatusChange>> => update(t, path`/reservations/${id}`, input),
  }
}

export function availabilityBlocksResource(t: Transport) {
  return {
    /**
     * The account's closed periods and blocked times, titles included. For
     * account-wide apps, or a team member through `forRequest(request)`; other
     * apps without an identity get 403 `identity_required`. A visitor-facing app
     * reads open times with `availability.list()` instead.
     */
    list: (): Promise<AvailabilityBlock[]> => get(t, path`/availability-blocks`),
  }
}

export function availabilityResource(t: Transport) {
  return {
    /**
     * Open and taken booking times per day (scope `availability:read`). Shows
     * that a time is taken, never a booking or who made it, so a visitor-facing
     * booking app needs no `reservations:read`.
     */
    list: (query: AvailabilityQuery): Promise<Availability> => get(t, path`/availability`, query),
  }
}

/** The header an invite's token travels in, so it stays out of URLs and request logs. */
export const INVITE_TOKEN_HEADER = 'x-marcapony-invite-token'

/** The header the proof of a checked code travels in, on a booking call. */
export const INVITE_PROOF_HEADER = 'x-marcapony-invite-proof'

/** URL-safe base64 of bounded length: the only shape an invite token has. */
const INVITE_TOKEN_SHAPE = /^[A-Za-z0-9_-]{16,128}$/

export function reservationInvitesResource(t: Transport) {
  // The token comes from a link the visitor controls. Anything that is not
  // shaped like a token is answered as the API answers an unknown one, without
  // a request: a damaged link must not turn into a header fetch refuses.
  const withToken = (token: string, proof?: string): Transport | null => {
    if (typeof token !== 'string' || !INVITE_TOKEN_SHAPE.test(token)) return null
    const headers: Record<string, string> = { [INVITE_TOKEN_HEADER]: token }
    // A proof the platform could not have issued is left out rather than sent:
    // the booking then answers `verification_required`, as it does without one.
    if (typeof proof === 'string' && INVITE_TOKEN_SHAPE.test(proof)) {
      headers[INVITE_PROOF_HEADER] = proof
    }
    return t.withHeaders(headers)
  }
  const unknownInvite = (): Promise<never> =>
    Promise.reject(new NotFoundError(404, 'not_found', 'Invite not found'))
  return {
    /**
     * The invite a link's token opens (scope `reservation-invites:use`): the
     * meeting, the pick if there is one, and the open times. An unknown,
     * malformed, replaced or withdrawn token throws `NotFoundError`; an invite that ran
     * out before a time was picked throws `InviteExpiredError`.
     */
    get: (token: string, query?: ReservationInviteQuery): Promise<ReservationInvite> => {
      const scoped = withToken(token)
      return scoped ? get(scoped, path`/reservation-invites/current`, query) : unknownInvite()
    },
    /**
     * E-mails the customer a 6-digit code, while the invite's
     * `verification.required` is true. Answers the masked address it went to;
     * in test mode, the app's test recipients get the code instead. Sent once,
     * never retried. One code a minute and five an hour per invite: more throws
     * `RateLimitError` with `retryAfter`. `ConflictError` with code
     * `verification_unavailable` means no code can reach this customer (the
     * business has to fix the address), `verification_not_required` that the
     * business does not ask for one, and `test_recipients_missing` that the app
     * is in test mode without a test recipient.
     */
    requestCode: (token: string): Promise<ReservationInviteCodeSent> => {
      const scoped = withToken(token)
      return scoped
        ? create(scoped, path`/reservation-invites/current/verification`)
        : unknownInvite()
    },
    /**
     * Checks the code the customer typed and answers the proof `book()` needs.
     * A wrong code throws `InviteCodeInvalidError` (with `attemptsRemaining`);
     * a code that ran out or was tried five times throws
     * `InviteCodeExpiredError`: ask for a new one.
     */
    checkCode: (token: string, code: string): Promise<ReservationInviteProof> => {
      const scoped = withToken(token)
      return scoped
        ? create(scoped, path`/reservation-invites/current/verification/check`, { code })
        : unknownInvite()
    },
    /**
     * Picks a time, or moves the pick while `booking.canChange` is true. The
     * booking is confirmed at once. While `verification.required` is true, pass
     * the proof `checkCode()` returned as `options.proof`; without a valid one
     * it throws `VerificationRequiredError`. A time taken in between throws
     * `ConflictError` with code `slot_taken`: read the invite again and let the
     * customer choose another.
     */
    book: (
      token: string,
      input: BookReservationInviteInput,
      options?: BookReservationInviteOptions,
    ): Promise<BookedReservationInvite> => {
      const scoped = withToken(token, options?.proof)
      return scoped
        ? create(scoped, path`/reservation-invites/current/book`, input, options)
        : unknownInvite()
    },
  }
}

export type ReservationsResource = ReturnType<typeof reservationsResource>
export type AvailabilityBlocksResource = ReturnType<typeof availabilityBlocksResource>
export type AvailabilityResource = ReturnType<typeof availabilityResource>
export type ReservationInvitesResource = ReturnType<typeof reservationInvitesResource>
