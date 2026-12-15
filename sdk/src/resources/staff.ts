import { MarcaponyError } from '../errors.js'
import { path } from '../path.js'
import { create, get, unwrap, type Transport } from '../transport.js'
import type {
  AppRecord,
  ListRecordsParams,
  RecordData,
  RecordPage,
  RecordWriteResult,
  StaffCustomerMatch,
  StaffPutRecordOptions,
  VerifiedCustomerPass,
} from '../types/index.js'

/**
 * One of the app's customer collections, for one customer, as a staff member
 * keeps it for them (a loyalty card at the till). The records still belong to
 * the customer: they read them with `me.records(name)` and they go with the
 * customer's erasure. The platform records the staff member as the writer.
 */
export interface StaffRecordCollectionClient<T extends RecordData = RecordData> {
  /** The record under this key, or null when there is none. */
  get: (key: string) => Promise<AppRecord<T> | null>
  /** One page of the customer's records. See `ListRecordsParams` for the filters. */
  list: (params?: ListRecordsParams) => Promise<RecordPage<T>>
  /**
   * Creates the record under this key or replaces it whole. `ifVersion`
   * writes only over that version, `createOnly` only when there is none yet;
   * otherwise `ConflictError`.
   */
  put: (key: string, data: T, options?: StaffPutRecordOptions) => Promise<RecordWriteResult<T>>
}

const isMissingRecord = (err: unknown): boolean =>
  err instanceof MarcaponyError && err.status === 404 && err.code === 'not_found'

function writeHeaders(
  options: StaffPutRecordOptions | undefined,
): Record<string, string> | undefined {
  if (options?.createOnly && options.ifVersion !== undefined) {
    throw new TypeError('marcapony-sdk: put takes ifVersion or createOnly, not both')
  }
  if (options?.createOnly) return { 'If-None-Match': '*' }
  if (options?.ifVersion !== undefined) return { 'If-Match': String(options.ifVersion) }
  return undefined
}

/**
 * What a staff member does for the business through a portal app: a portal
 * user whose portal role the business marked as a staff role. The platform
 * checks the staff role and the permission behind each call; a customer
 * without a staff role gets 403 `scoped_route_required`.
 */
export function staffResource(t: Transport) {
  return {
    customerPass: {
      /**
       * Who is at the till: the customer named by the pass their QR shows
       * (`me.customerPass.issue` on their phone). Needs a permission that
       * grants `customers.staff.identify`. A forged pass, one of another
       * business or of a customer that is gone answers `invalid_pass`; an
       * expired one `pass_expired`, so ask the customer to show it again.
       * Store `passId` with a redemption so one pass redeems once.
       */
      verify: (token: string): Promise<VerifiedCustomerPass> =>
        create(t, path`/staff/customer-pass/verify`, { token }),
    },
    customers: {
      /**
       * Finds a customer who has no QR with them, by name, e-mail or the last
       * digits of their phone (3 to 100 characters, at most 10 matches).
       * Needs a permission that grants `customers.staff.search`, which counts
       * as a manager permission unless it says `level: "staff"`. Answers hints
       * only, never the whole phone number or e-mail address.
       */
      search: (q: string): Promise<StaffCustomerMatch[]> => get(t, path`/staff/customers`, { q }),
    },
    /**
     * A customer's own records in one of the app's customer collections:
     * `staff.customerRecords(customerId)('cards').get('card')`. Reads need a
     * permission that grants `records.customer.staff.read`, writes
     * `records.customer.staff.write`. Take the customer id from a verified
     * pass (or a manager's search), never from the browser. A customer who is
     * not the business's, or was erased, throws `NotFoundError` with code
     * `customer_not_found` on every call, `get` included: only a missing record
     * is null.
     */
    customerRecords:
      (customerId: string) =>
      <T extends RecordData = RecordData>(collection: string): StaffRecordCollectionClient<T> => ({
        get: async (key) => {
          try {
            return unwrap(
              await t.request<{ data: AppRecord<T> }>({
                method: 'GET',
                path: path`/staff/customers/${customerId}/records/${collection}/${key}`,
              }),
            )
          } catch (err) {
            if (isMissingRecord(err)) return null
            throw err
          }
        },
        list: (params) =>
          t.request<RecordPage<T>>({
            method: 'GET',
            path: path`/staff/customers/${customerId}/records/${collection}`,
            query: params,
          }),
        put: (key, data, options) =>
          t
            .request<{ data: RecordWriteResult<T> }>({
              method: 'PUT',
              path: path`/staff/customers/${customerId}/records/${collection}/${key}`,
              body: { data },
              headers: writeHeaders(options),
              idempotencyKey: options?.idempotencyKey,
            })
            .then(unwrap),
      }),
  }
}

export type StaffClient = ReturnType<typeof staffResource>
