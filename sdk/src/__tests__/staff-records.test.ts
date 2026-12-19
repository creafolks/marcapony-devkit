import { describe, expect, it } from 'bun:test'
import { ConflictError, createClient, NotFoundError } from '../index'

const BASE = 'https://api.test/ext/v1'

function setup(respond: () => Response) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return respond()
  }) as typeof globalThis.fetch
  const mp = createClient({ apiKey: 'mpk_test', baseUrl: BASE, fetch, maxRetries: 0 })
  const staff = mp.forRequest(
    new Request('https://app.test/', { headers: { 'x-marcapony-identity': 'a.b.c' } }),
  ).staff
  return { mp, staff, calls }
}

const record = { key: 'card', data: { stamps: 3 }, version: 2, createdAt: 'c', updatedAt: 'u' }

describe("a customer's records kept by staff", () => {
  it('reads a record of the customer on the staff route, with the identity', async () => {
    const { staff, calls } = setup(() => Response.json({ data: record }))
    expect(await staff.customerRecords('cus-1')('cards').get('card')).toEqual(record)
    expect(calls[0]!.url).toBe(`${BASE}/staff/customers/cus-1/records/cards/card`)
    expect(new Headers(calls[0]!.init.headers).get('x-marcapony-identity')).toBe('a.b.c')
  })

  it('answers null for a missing record', async () => {
    const { staff } = setup(() =>
      Response.json({ error: { code: 'not_found', message: 'Record not found' } }, { status: 404 }),
    )
    expect(await staff.customerRecords('cus-1')('cards').get('card')).toBeNull()
  })

  it('throws for a customer who is not the business, also on get', async () => {
    const { staff } = setup(() =>
      Response.json(
        { error: { code: 'customer_not_found', message: 'Customer not found' } },
        { status: 404 },
      ),
    )
    const error = await staff
      .customerRecords('cus-x')('cards')
      .get('card')
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(NotFoundError)
    expect(error).toMatchObject({ code: 'customer_not_found' })
  })

  it('lists with the filters as query parameters', async () => {
    const { staff, calls } = setup(() => Response.json({ data: [], meta: { nextCursor: null } }))
    await staff.customerRecords('cus-1')('ledger').list({ index: 'at', gte: '2026-12-15' })
    expect(calls[0]!.url).toBe(
      `${BASE}/staff/customers/cus-1/records/ledger?index=at&gte=2026-12-15`,
    )
  })

  it('writes over a version with If-Match and creates once with If-None-Match', async () => {
    const { staff, calls } = setup(() => Response.json({ data: record }))
    const cards = staff.customerRecords('cus-1')('cards')
    await cards.put('card', { stamps: 3 }, { ifVersion: 1 })
    await cards.put('stamp-p1', { stamps: 3 }, { createOnly: true })
    await cards.put('card', { stamps: 4 })
    const headers = calls.map((call) => new Headers(call.init.headers))
    expect(headers[0]!.get('If-Match')).toBe('1')
    expect(headers[1]!.get('If-None-Match')).toBe('*')
    expect(headers[2]!.get('If-Match')).toBeNull()
    expect(headers[2]!.get('If-None-Match')).toBeNull()
    expect(calls[0]!.init.method).toBe('PUT')
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ data: { stamps: 3 } })
  })

  it('refuses ifVersion and createOnly together before any request', async () => {
    const { staff, calls } = setup(() => Response.json({ data: record }))
    expect(() =>
      staff.customerRecords('cus-1')('cards').put('card', {}, { ifVersion: 1, createOnly: true }),
    ).toThrow(TypeError)
    expect(calls).toHaveLength(0)
  })

  it('surfaces a taken key as ConflictError', async () => {
    const { staff } = setup(() =>
      Response.json({ error: { code: 'conflict', message: 'Exists' } }, { status: 409 }),
    )
    const error = await staff
      .customerRecords('cus-1')('ledger')
      .put('stamp-p1', {}, { createOnly: true })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ConflictError)
  })
})

describe('finding a customer without a QR', () => {
  it('searches on the staff route', async () => {
    const match = { id: 'cus-1', name: 'Ayşe', phoneHint: '4567', emailHint: 'a***@example.com' }
    const { staff, calls } = setup(() => Response.json({ data: [match] }))
    expect(await staff.customers.search('Ayşe')).toEqual([match])
    expect(calls[0]!.url).toBe(`${BASE}/staff/customers?q=Ay%C5%9Fe`)
  })
})

describe('event counts', () => {
  it('asks for the named events of the app, server side', async () => {
    const summary = { weeks: [], newCustomers: 1, returningCustomers: 2 }
    const { mp, calls } = setup(() => Response.json({ data: summary }))
    expect(
      await mp.events.summary({
        events: ['visit_recorded', 'reward_redeemed'],
        from: '2026-12-01',
        to: '2026-12-14',
      }),
    ).toEqual(summary)
    expect(calls[0]!.url).toBe(
      `${BASE}/events/summary?events=visit_recorded%2Creward_redeemed&from=2026-12-01&to=2026-12-14`,
    )
    expect(new Headers(calls[0]!.init.headers).get('x-marcapony-identity')).toBeNull()
  })
})
