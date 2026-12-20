import { describe, expect, it } from 'bun:test'
import {
  createClient,
  InsufficientScopeError,
  NoPortalUserError,
  NotFoundError,
  NotificationCategoryError,
  RateLimitError,
  ScopePendingError,
  ValidationError,
} from '../index'

const KEY = 'mpk_test-key'
const BASE = 'https://x.test/ext/v1'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function makeFetch(responses: Response[]) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    const next = responses.shift()
    if (!next) throw new Error('unexpected extra request')
    return next
  }) as typeof globalThis.fetch
  return { fetch: fetchImpl, calls }
}

const input = {
  customer: 'cus_1',
  category: 'reward',
  title: 'Ödülün hazır',
  body: 'Bir sonraki ziyaretinde kahven bizden.',
  path: '/rewards',
  tag: 'reward-ready',
  idempotencyKey: 'reward-42',
}

async function failure(call: () => Promise<unknown>): Promise<unknown> {
  return call().catch((error: unknown) => error)
}

describe('notifications.send', () => {
  it('posts the input and returns the id and status', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ data: { id: 'ntf_1', status: 'queued' } }, 202),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
    expect(await mp.notifications.send(input)).toEqual({ id: 'ntf_1', status: 'queued' })
    expect(calls[0]?.url).toBe(`${BASE}/notifications`)
    expect(calls[0]?.init.method).toBe('POST')
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual(input)
    const headers = calls[0]?.init.headers as Record<string, string>
    // The key is in the body only, never the header the platform replays.
    expect(headers['Idempotency-Key']).toBeUndefined()
    expect(headers['x-marcapony-identity']).toBeUndefined()
  })

  it('sends again with the same key after a refusal, and the server answers afresh', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ error: { code: 'no_portal_user', message: 'no portal account' } }, 409),
      jsonResponse(
        {
          error: {
            code: 'scope_missing',
            message: 'waiting',
            details: { scope: 'notifications:send', pending: true },
          },
        },
        403,
      ),
      jsonResponse({ data: { id: 'ntf_3', status: 'queued' } }, 202),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
    expect(await failure(() => mp.notifications.send(input))).toBeInstanceOf(NoPortalUserError)
    expect(await failure(() => mp.notifications.send(input))).toBeInstanceOf(ScopePendingError)
    expect(await mp.notifications.send(input)).toEqual({ id: 'ntf_3', status: 'queued' })
    expect(calls).toHaveLength(3)
    for (const call of calls) {
      expect((call.init.headers as Record<string, string>)['Idempotency-Key']).toBeUndefined()
      expect(JSON.parse(String(call.init.body)).idempotencyKey).toBe('reward-42')
    }
  })

  it('still retries a server error, as the body key makes it safe', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ error: { code: 'server_error', message: 'try again' } }, 503),
      jsonResponse({ data: { id: 'ntf_4', status: 'queued' } }, 202),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
    expect(await mp.notifications.send(input)).toEqual({ id: 'ntf_4', status: 'queued' })
    expect(calls).toHaveLength(2)
  })

  it('leaves out path and tag when not given, and hands back a simulated send', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ data: { id: 'ntf_2', status: 'simulated' } }, 202),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
    const { path: _path, tag: _tag, ...bare } = input
    expect(await mp.notifications.send(bare)).toEqual({ id: 'ntf_2', status: 'simulated' })
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual(bare)
  })

  it('refuses an input that cannot be valid before any request', async () => {
    const { fetch, calls } = makeFetch([])
    const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
    for (const bad of [
      { ...input, customer: '' },
      { ...input, category: 'Reward' },
      { ...input, title: 'x'.repeat(61) },
      { ...input, body: '' },
      { ...input, body: 'x'.repeat(161) },
      { ...input, path: 'https://evil.example/' },
      { ...input, path: '/a/../b' },
      { ...input, tag: 'has space' },
      { ...input, idempotencyKey: '' },
    ]) {
      expect(await failure(() => mp.notifications.send(bad))).toBeInstanceOf(TypeError)
    }
    expect(calls).toHaveLength(0)
  })

  it('raises each refusal as its own error', async () => {
    const cases: Array<[number, string, Record<string, unknown> | undefined, unknown]> = [
      [400, 'invalid_title', undefined, ValidationError],
      [403, 'scope_missing', { scope: 'notifications:send' }, InsufficientScopeError],
      [403, 'scope_missing', { scope: 'notifications:send', pending: true }, ScopePendingError],
      [403, 'category_unknown', undefined, NotificationCategoryError],
      [404, 'customer_not_found', undefined, NotFoundError],
      [409, 'no_portal_user', undefined, NoPortalUserError],
      [429, 'quota_exceeded', undefined, RateLimitError],
    ]
    for (const [status, code, details, type] of cases) {
      const { fetch, calls } = makeFetch([
        jsonResponse({ error: { code, message: code, ...(details ? { details } : {}) } }, status),
      ])
      const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
      const error = await failure(() => mp.notifications.send(input))
      expect(error).toBeInstanceOf(type as new (...args: never[]) => unknown)
      expect((error as { code: string }).code).toBe(code)
      // A refusal, and a day's quota, are never retried.
      expect(calls).toHaveLength(1)
      if (code === 'scope_missing') {
        expect((error as InsufficientScopeError).scope).toBe('notifications:send')
      }
    }
  })

  it('is not on the client of a signed-in person, nor in the browser module', async () => {
    const { fetch } = makeFetch([])
    const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
    const scoped = mp.forRequest(
      new Request('https://app.test/', { headers: { 'x-marcapony-identity': 'a.b.c' } }),
    )
    expect('notifications' in scoped).toBe(false)
    const browser = await import('../browser')
    expect('notifications' in browser).toBe(false)
  })
})
