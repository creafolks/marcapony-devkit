import { path } from '../path.js'
import { create, get, list, update, type Transport } from '../transport.js'
import type {
  Availability,
  AvailabilityBlock,
  AvailabilityQuery,
  CreatedReservation,
  CreateReservationInput,
  ListParams,
  Page,
  RequestOptions,
  Reservation,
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

export type ReservationsResource = ReturnType<typeof reservationsResource>
export type AvailabilityBlocksResource = ReturnType<typeof availabilityBlocksResource>
export type AvailabilityResource = ReturnType<typeof availabilityResource>
