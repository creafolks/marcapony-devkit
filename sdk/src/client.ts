import { UnauthorizedError } from './errors.js'
import {
  createIdentityKeys,
  createIdentityVerifier,
  IDENTITY_HEADER,
  type Identity,
  type IdentityKeys,
} from './identity.js'
import { resolveOptions, type MarcaponyClientOptions, type ResolvedOptions } from './options.js'
import { Transport } from './transport.js'
import type { RecordData } from './types/index.js'
import { blogAuthorsResource, type BlogAuthorsResource } from './resources/blog-authors.js'
import { blogCategoriesResource, type BlogCategoriesResource } from './resources/blog-categories.js'
import { businessResource, type BusinessResource } from './resources/business.js'
import {
  categoriesResource,
  highlightedProductsResource,
  productsResource,
  variantTypesResource,
  type CategoriesResource,
  type HighlightedProductsResource,
  type ProductsResource,
  type VariantTypesResource,
} from './resources/catalog.js'
import { customersResource, type CustomersResource } from './resources/customers.js'
import { eventsResource, type EventsResource } from './resources/events.js'
import { libraryItemsResource, type LibraryItemsResource } from './resources/library-items.js'
import {
  notificationsResource,
  type NotificationsResource,
} from './resources/notifications.js'
import {
  formSubmissionsResource,
  type FormSubmissionsResource,
} from './resources/form-submissions.js'
import { meResource, type MeClient } from './resources/me.js'
import { mediaResource, type MediaResource } from './resources/media.js'
import { memberClient, type MemberClient } from './resources/member.js'
import { staffResource, type StaffClient } from './resources/staff.js'
import { ordersResource, type OrdersResource } from './resources/orders.js'
import {
  discountsResource,
  paymentLinksResource,
  type DiscountsResource,
  type PaymentLinksResource,
} from './resources/payments.js'
import { personasResource, type PersonasResource } from './resources/personas.js'
import { recordsResource, type RecordCollectionClient } from './resources/records.js'
import { postsResource, type PostsResource } from './resources/posts.js'
import {
  availabilityBlocksResource,
  availabilityResource,
  reservationInvitesResource,
  reservationsResource,
  type AvailabilityBlocksResource,
  type AvailabilityResource,
  type ReservationInvitesResource,
  type ReservationsResource,
} from './resources/reservations.js'
import {
  regionsResource,
  siteResource,
  type RegionsResource,
  type SiteResource,
} from './resources/site.js'

/**
 * A client acting as the signed-in person of one request. A customer (a
 * signed-in visitor of an app that uses portal accounts) uses `me`; a team
 * member (member tool) uses the account groups.
 * Which one applies is fixed by the app: a customer-facing app only ever gets
 * customer identities and a team tool only member identities.
 *
 * Create it per request and never keep it, or anything it returned, in module
 * scope: a worker isolate serves many people, and a cached answer would be
 * shown to the next one.
 */
export type ScopedClient = {
  /** The identity's kind, read from the token without verifying it (the platform verifies every call). */
  kind: 'customer' | 'member' | null
  me: MeClient
  /**
   * The app's shared collections, read and written as this person: a
   * `signed_in` collection needs it, and a team member writes here.
   */
  records: SharedRecords
  /**
   * What a staff member does for the business: a portal user whose portal
   * role the business marked as a staff role. Anyone else gets 403.
   */
  staff: StaffClient
} & MemberClient

/** A shared collection by name (`"scope": "shared"` in marcapony.json). */
export type SharedRecords = <T extends RecordData = RecordData>(
  collection: string,
) => RecordCollectionClient<T>

export interface MarcaponyClient {
  /**
   * Who is signed in on this request, or null. Only apps that use portal
   * accounts (`"accounts": "portal"` on a public app, or a portal app) and
   * dashboard apps receive one; null for a visitor who has not signed in or
   * whom the business has not given the app. For display; the platform
   * enforces access.
   */
  identity: (request: Request) => Promise<Identity | null>
  /**
   * A client that acts as the signed-in person of this request: `me` for a
   * customer of an app that uses portal accounts, the account groups for a
   * team member. Throws without an identity.
   */
  forRequest: (request: Request) => ScopedClient
  site: SiteResource
  business: BusinessResource
  regions: RegionsResource
  products: ProductsResource
  categories: CategoriesResource
  highlightedProducts: HighlightedProductsResource
  variantTypes: VariantTypesResource
  customers: CustomersResource
  reservations: ReservationsResource
  availabilityBlocks: AvailabilityBlocksResource
  /** Open and taken booking times (scope `availability:read`); no booking details. */
  availability: AvailabilityResource
  /** Opens one booking invite by its link token (scope `reservation-invites:use`). */
  reservationInvites: ReservationInvitesResource
  orders: OrdersResource
  paymentLinks: PaymentLinksResource
  discounts: DiscountsResource
  formSubmissions: FormSubmissionsResource
  posts: PostsResource
  blogAuthors: BlogAuthorsResource
  blogCategories: BlogCategoriesResource
  media: MediaResource
  /**
   * Conversations with the account's characters. Not on `forRequest()`: these
   * calls never act as a signed-in person. Needs the `personas:chat` scope.
   */
  personas: PersonasResource
  /**
   * What the app says happened, for the owner's automations: the events it
   * declares under `events` in marcapony.json. Not on `forRequest()`: an event
   * comes from the app's server, never from a signed-in person.
   */
  events: EventsResource
  /**
   * Notifies one of the business's customers in their portal inbox and on
   * their devices (`notifications` in marcapony.json, scope
   * `notifications:send`). Not on `forRequest()`: a notification comes from
   * the app's server, never from a signed-in person.
   */
  notifications: NotificationsResource
  /**
   * The app's business library items that it writes per account
   * (`libraryItems` in marcapony.json without `component`). Server only,
   * with the `library:write` permission.
   */
  libraryItems: LibraryItemsResource
  /**
   * The app's shared collections, without a signed-in person: any `public`
   * collection, and writes to one whose `write` lists `"server"`. Use
   * `forRequest(request).records` for a `signed_in` collection. A public read
   * can be up to a minute old.
   */
  records: SharedRecords
}

/** Creates a client for the external API. Use it from server code only. */
export function createClient(options: MarcaponyClientOptions): MarcaponyClient {
  const resolved = resolveOptions(options)
  return buildClient({
    options: resolved,
    keys: createIdentityKeys({ baseUrl: resolved.baseUrl, fetch: resolved.fetch }),
    transport: new Transport(resolved),
  })
}

/** What a client is made of, for the SDK's own handlers. Not part of the public surface. */
export interface ClientParts {
  options: ResolvedOptions
  /** The platform's signing keys, one cache for every token the client checks. */
  keys: IdentityKeys
  transport: Transport
}

const partsByClient = new WeakMap<MarcaponyClient, ClientParts>()

/** The parts of a client made by `createClient`; null for any other object. */
export function clientParts(mp: MarcaponyClient): ClientParts | null {
  return partsByClient.get(mp) ?? null
}

/** The same client with extra headers on every request it sends. */
export function clientWithHeaders(
  parts: ClientParts,
  headers: Record<string, string>,
): MarcaponyClient {
  return buildClient({ ...parts, transport: parts.transport.withHeaders(headers) })
}

function buildClient(parts: ClientParts): MarcaponyClient {
  const { options: resolved, keys, transport: t } = parts
  const verify = resolved.appId
    ? createIdentityVerifier({
        appId: resolved.appId,
        baseUrl: resolved.baseUrl,
        fetch: resolved.fetch,
        keys,
      })
    : null

  const client: MarcaponyClient = {
    identity: async (request) => {
      if (!verify) {
        throw new Error(
          'marcapony-sdk: identity() needs the app id. Pass appId: env.MARCAPONY_APP_ID to createClient.',
        )
      }
      return verify(request.headers.get(IDENTITY_HEADER))
    },
    forRequest: (request) => {
      const token = request.headers.get(IDENTITY_HEADER)
      if (!token) {
        throw new UnauthorizedError(
          401,
          'invalid_identity',
          'forRequest: this request carries no signed-in user. Answer 401 or send the visitor to sign in.',
        )
      }
      const scoped = t.withHeaders({ [IDENTITY_HEADER]: token })
      return {
        kind: unverifiedKind(token),
        me: meResource(scoped),
        records: recordsResource(scoped, 'shared'),
        staff: staffResource(scoped),
        ...memberClient(scoped),
      }
    },
    site: siteResource(t),
    business: businessResource(t),
    regions: regionsResource(t),
    products: productsResource(t),
    categories: categoriesResource(t),
    highlightedProducts: highlightedProductsResource(t),
    variantTypes: variantTypesResource(t),
    customers: customersResource(t),
    reservations: reservationsResource(t),
    availabilityBlocks: availabilityBlocksResource(t),
    availability: availabilityResource(t),
    reservationInvites: reservationInvitesResource(t),
    orders: ordersResource(t),
    paymentLinks: paymentLinksResource(t),
    discounts: discountsResource(t),
    formSubmissions: formSubmissionsResource(t),
    posts: postsResource(t),
    blogAuthors: blogAuthorsResource(t),
    blogCategories: blogCategoriesResource(t),
    media: mediaResource(t),
    personas: personasResource(t),
    events: eventsResource(t),
    notifications: notificationsResource(t),
    libraryItems: libraryItemsResource(t),
    records: recordsResource(t, 'shared'),
  }
  partsByClient.set(client, parts)
  return client
}

/**
 * The `kind` claim of an identity token, read WITHOUT verifying it: a hint for
 * which half of the scoped client applies. The platform verifies every call and
 * refuses the wrong kind, so a forged value only gets the caller 401s.
 */
function unverifiedKind(token: string): 'customer' | 'member' | null {
  try {
    const part = token.split('.')[1]
    if (!part) return null
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'))
    const kind = (JSON.parse(json) as { kind?: unknown }).kind
    return kind === 'customer' || kind === 'member' ? kind : null
  } catch {
    return null
  }
}
