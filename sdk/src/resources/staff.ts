import { path } from '../path.js'
import { create, type Transport } from '../transport.js'
import type { VerifiedCustomerPass } from '../types/index.js'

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
  }
}

export type StaffClient = ReturnType<typeof staffResource>
