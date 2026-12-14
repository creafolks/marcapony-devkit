import { describe, expect, it } from 'bun:test'
import { createClient } from '../index'

const BASE = 'https://api.test/ext/v1'

function scoped(respond: () => Response) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return respond()
  }) as typeof globalThis.fetch
  const mp = createClient({ apiKey: 'mpk_test', baseUrl: BASE, fetch, maxRetries: 0 })
  const client = mp.forRequest(
    new Request('https://app.test/', { headers: { 'x-marcapony-identity': 'a.b.c' } }),
  )
  return { client, calls }
}

describe('the customer pass', () => {
  it('issues a pass for the signed-in customer with their identity', async () => {
    const pass = { token: 'mpp1.x', expiresAt: 'e', refreshAfter: 'r' }
    const { client, calls } = scoped(() => Response.json({ data: pass }))
    expect(await client.me.customerPass.issue()).toEqual(pass)
    expect(calls[0]!.url).toBe(`${BASE}/me/customer-pass`)
    expect(calls[0]!.init.method).toBe('POST')
    expect(new Headers(calls[0]!.init.headers).get('x-marcapony-identity')).toBe('a.b.c')
  })

  it('verifies a scanned pass on the staff route', async () => {
    const verified = {
      customerId: 'c1',
      name: 'Ayşe',
      passId: 'p1',
      issuedAt: 'i',
      expiresAt: 'e',
    }
    const { client, calls } = scoped(() => Response.json({ data: verified }))
    expect(await client.staff.customerPass.verify('mpp1.x')).toEqual(verified)
    expect(calls[0]!.url).toBe(`${BASE}/staff/customer-pass/verify`)
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ token: 'mpp1.x' })
  })

  it('surfaces an expired pass as its error code', async () => {
    const { client } = scoped(() =>
      Response.json(
        { error: { code: 'pass_expired', message: 'The pass ran out' } },
        { status: 400 },
      ),
    )
    await expect(client.staff.customerPass.verify('mpp1.x')).rejects.toMatchObject({
      code: 'pass_expired',
    })
  })
})
