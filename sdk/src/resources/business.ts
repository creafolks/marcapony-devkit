import { path } from '../path.js'
import { get, type Transport } from '../transport.js'
import type { BusinessInfo } from '../types/index.js'

export function businessResource(t: Transport) {
  return {
    /**
     * The business record: what the business is, how it operates, its FAQ,
     * contact details and links, in one locale (`locale` must be one the site
     * serves, else the call fails with a 400; the default is the account's
     * default language). Needs `business:read`.
     */
    get: (params?: { locale?: string }): Promise<BusinessInfo> => get(t, path`/business`, params),
  }
}

export type BusinessResource = ReturnType<typeof businessResource>
