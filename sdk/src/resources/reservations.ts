import { NotFoundError } from '../errors.js'
import { path } from '../path.js'
import { create, get, list, update, type Transport } from '../transport.js'
import type {
  Availability,
  AvailabilityBlock,
  AvailabilityQuery,
  BookedReservationInvite,
  BookReservationInviteInput,
  CreatedReservation,
  CreateReservationInput,
  ListParams,
  Page,
  RequestOptions,
  Reservation,
  ReservationInvite,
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

/** URL-safe base64 of bounded length: the only shape an invite token has. */
const INVITE_TOKEN_SHAPE = /^[A-Za-z0-9_-]{16,128}$/

export function reservationInvitesResource(t: Transport) {
  // The token comes from a link the visitor controls. Anything that is not
  // shaped like a token is answered as the API answers an unknown one, without
  // a request: a damaged link must not turn into a header fetch refuses.
  const withToken = (token: string): Transport | null =>
    typeof token === 'string' && INVITE_TOKEN_SHAPE.test(token)
      ? t.withHeaders({ [INVITE_TOKEN_HEADER]: token })
      : null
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
     * Picks a time, or moves the pick while `booking.canChange` is true. The
     * booking is confirmed at once. A time taken in between throws
     * `ConflictError` with code `slot_taken`: read the invite again and let the
     * customer choose another.
     */
    book: (
      token: string,
      input: BookReservationInviteInput,
      options?: RequestOptions,
    ): Promise<BookedReservationInvite> => {
      const scoped = withToken(token)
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
