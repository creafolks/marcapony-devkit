import { describe, expect, it } from 'bun:test'
import {
  ConflictError,
  createClient,
  NotFoundError,
  RateLimitError,
  ScopePendingError,
  ValidationError,
  type CreateCustomerRequestInput,
  type CustomerQuoteDetail,
  type CustomerRequest,
} from '../index'

const BASE = 'https://api.test/ext/v1'

const REQUEST: CustomerRequest = {
  id: 'd1',
  stageLabel: 'Received',
  createdAt: '2026-12-31T10:00:00.000Z',
  updatedAt: '2026-12-31T10:00:00.000Z',
  expectedDate: '2027-02-15',
  note: 'Izmir branch',
  items: [
    {
      position: 0,
      productId: 'p1',
      productVariantId: 'v1',
      name: 'Mug',
      variantLabel: 'Blue',
      quantity: 40,
      note: null,
    },
  ],
  quotes: [{ id: 'q1', status: 'sent' }],
}

const QUOTE: CustomerQuoteDetail = {
  id: 'q1',
  kind: 'quote',
  number: 'Q-0007',
  revision: 1,
  status: 'sent',
  currency: 'TRY',
  total: 4800,
  sentAt: '2026-12-31T12:00:00.000Z',
  validUntil: '2027-01-15T12:00:00.000Z',
  acceptedAt: null,
  dealId: 'd1',
  revisionPending: false,
  payment: 'none',
  portalPath: '/quotes/q1',
  items: [
    {
      position: 0,
      name: 'Mug',
      description: null,
      variantLabel: 'Blue',
      unitPrice: 100,
      quantity: 40,
      lineTotal: 4000,
    },
  ],
  subtotal: 4000,
  discountAmount: 0,
  taxAmount: 800,
  shippingAmount: 0,
  replacedById: null,
}

const INPUT: CreateCustomerRequestInput = {
  items: [{ productId: 'p1', variantId: 'v1', quantity: 40 }],
  note: 'Izmir branch',
  expectedDate: '2027-02-15',
}

function customer(respond: () => Response) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return respond()
  }) as typeof globalThis.fetch
  const mp = createClient({ apiKey: 'mpk_test', baseUrl: BASE, fetch, maxRetries: 1 })
  const scoped = mp.forRequest(
    new Request('https://app.test/', { headers: { 'x-marcapony-identity': 'a.b.c' } }),
  )
  return { me: scoped.me, calls }
}

function refusal(status: number, error: Record<string, unknown>) {
  return () => Response.json({ error }, { status })
}

describe('me.deals', () => {
  it('sends the request as the signed-in customer, with its idempotency key', async () => {
    const { me, calls } = customer(() => Response.json({ data: REQUEST }, { status: 201 }))
    const sent = await me.deals.create(INPUT, { idempotencyKey: 'request-1' })
    expect(sent).toEqual(REQUEST)
    expect(sent.simulated).toBeUndefined()
    expect(`${calls[0]!.init.method} ${calls[0]!.url}`).toBe(`POST ${BASE}/me/deals`)
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(INPUT)
    const headers = new Headers(calls[0]!.init.headers)
    expect(headers.get('Idempotency-Key')).toBe('request-1')
    expect(headers.get('x-marcapony-identity')).toBe('a.b.c')
  })

  it('reads a page and one request', async () => {
    const page = { data: [REQUEST], meta: { page: 2, perPage: 20, total: 21 } }
    const listed = customer(() => Response.json(page))
    expect(await listed.me.deals.list({ page: 2, perPage: 20 })).toEqual(page)
    expect(listed.calls[0]!.url).toBe(`${BASE}/me/deals?page=2&perPage=20`)

    const single = customer(() => Response.json({ data: REQUEST }))
    expect(await single.me.deals.get('d1')).toEqual(REQUEST)
    expect(single.calls[0]!.url).toBe(`${BASE}/me/deals/d1`)
  })

  it('answers the whole request in test mode, marked as simulated', async () => {
    const simulated = { ...REQUEST, id: 'test_1', quotes: [], simulated: true, scopePending: true }
    const { me } = customer(() => Response.json({ data: simulated }, { status: 201 }))
    const sent = await me.deals.create(INPUT)
    expect(sent.simulated).toBe(true)
    expect(sent.scopePending).toBe(true)
    expect(sent.items[0]!.name).toBe('Mug')
  })

  it('is sent once without an idempotency key, retried with one', async () => {
    const failing = refusal(503, { code: 'server_error', message: 'x' })
    const once = customer(failing)
    await expect(once.me.deals.create(INPUT)).rejects.toThrow()
    expect(once.calls).toHaveLength(1)
    const retried = customer(failing)
    await expect(retried.me.deals.create(INPUT, { idempotencyKey: 'k' })).rejects.toThrow()
    expect(retried.calls).toHaveLength(2)
  })

  it('names the refused line', async () => {
    const field = { field: 'items.0.productId', message: 'Line 1: the product is not available' }
    const { me } = customer(
      refusal(400, { code: 'validation_failed', message: field.message, fields: [field] }),
    )
    const error = await me.deals.create(INPUT).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ValidationError)
    expect((error as ValidationError).fields).toEqual([field])
  })

  it('raises the hourly limit as a RateLimitError without retryAfter', async () => {
    const { me } = customer(
      refusal(429, { code: 'rate_limited', message: 'At most 10 requests an hour' }),
    )
    const error = await me.deals.create(INPUT).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RateLimitError)
    expect((error as RateLimitError).retryAfter).toBeNull()
  })

  it('maps a used key, a waiting scope and a missing request', async () => {
    const conflict = customer(refusal(409, { code: 'conflict', message: 'x' }))
    await expect(conflict.me.deals.create(INPUT)).rejects.toBeInstanceOf(ConflictError)

    const pending = customer(
      refusal(403, {
        code: 'insufficient_scope',
        message: 'x',
        details: { scope: 'deals:write', pending: true },
      }),
    )
    const error = await pending.me.deals.create(INPUT).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ScopePendingError)
    expect((error as ScopePendingError).scope).toBe('deals:write')

    const missing = customer(refusal(404, { code: 'not_found', message: 'x' }))
    await expect(missing.me.deals.get('test_1')).rejects.toBeInstanceOf(NotFoundError)
  })
})

describe('me.quotes', () => {
  it('reads a page, narrowed by status', async () => {
    const page = { data: [QUOTE], meta: { page: 1, perPage: 10, total: 1 } }
    const { me, calls } = customer(() => Response.json(page))
    expect(await me.quotes.list({ page: 1, perPage: 10, status: 'sent' })).toEqual(page)
    expect(calls[0]!.url).toBe(`${BASE}/me/quotes?page=1&perPage=10&status=sent`)
    await me.quotes.list()
    expect(calls[1]!.url).toBe(`${BASE}/me/quotes`)
  })

  it('reads one quote with its lines and its portal path', async () => {
    const { me, calls } = customer(() => Response.json({ data: QUOTE }))
    const quote = await me.quotes.get('q1')
    expect(quote).toEqual(QUOTE)
    expect(quote.portalPath).toBe('/quotes/q1')
    expect(`${calls[0]!.init.method} ${calls[0]!.url}`).toBe(`GET ${BASE}/me/quotes/q1`)
  })

  it("answers another customer's quote as a missing one", async () => {
    const { me } = customer(refusal(404, { code: 'not_found', message: 'x' }))
    await expect(me.quotes.get('q2')).rejects.toBeInstanceOf(NotFoundError)
  })
})
