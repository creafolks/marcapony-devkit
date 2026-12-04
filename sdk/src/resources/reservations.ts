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

export function reservationInvitesResource(t: Transport) {
  const withToken = (token: string): Transport => {
    if (typeof token !== 'string' || token.trim() === '') {
      throw new Error('marcapony-sdk: an invite token is required')
    }
    return t.withHeaders({ [INVITE_TOKEN_HEADER]: token })
  }
  return {
    /**
     * The invite a link's token opens (scope `reservation-invites:use`): the
     * meeting, the pick if there is one, and the open times. An unknown,
     * replaced or withdrawn token throws `NotFoundError`; an invite that ran
     * out before a time was picked throws `InviteExpiredError`.
     */
    get: (token: string, query?: ReservationInviteQuery): Promise<ReservationInvite> =>
      get(withToken(token), path`/reservation-invites/current`, query),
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
    ): Promise<BookedReservationInvite> =>
      create(withToken(token), path`/reservation-invites/current/book`, input, options),
  }
}

export type ReservationsResource = ReturnType<typeof reservationsResource>
export type AvailabilityBlocksResource = ReturnType<typeof availabilityBlocksResource>
export type AvailabilityResource = ReturnType<typeof availabilityResource>
export type ReservationInvitesResource = ReturnType<typeof reservationInvitesResource>
