import { describe, expect, it } from 'bun:test'
import { createClient, ProductStatus, type Availability } from '../index'
import {
  ConflictError,
  InsufficientScopeError,
  InviteCodeExpiredError,
  InviteCodeInvalidError,
  InviteExpiredError,
  NotFoundError,
  RateLimitError,
  ScopePendingError,
  ServerError,
  ValidationError,
  VerificationRequiredError,
} from '../errors'

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

function makeFetch(responses: Array<Response | (() => Response)>): {
  fetch: typeof globalThis.fetch
  calls: Array<{ url: string; init: RequestInit }>
} {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    const next = responses.shift()
    if (!next) throw new Error('unexpected extra request')
    return typeof next === 'function' ? next() : next
  }) as typeof globalThis.fetch
  return { fetch: fetchImpl, calls }
}

const KEY = 'mpk_test-key'
const INVITE_TOKEN = 'kq3Zt0p9mB7s1XyW4vN8aR2cE6uH5jLdQfGiOoTzPlM'

describe('createClient', () => {
  it('sends the bearer key and unwraps the envelope', async () => {
    const { fetch, calls } = makeFetch([jsonResponse({ data: { id: 's1', name: 'Acme' } })])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const site = await mp.site.get()
    expect(site).toEqual({ id: 's1', name: 'Acme' } as never)
    expect(calls[0]?.url).toBe('https://x.test/ext/v1/site')
    expect((calls[0]?.init.headers as Record<string, string>)?.Authorization).toBe(`Bearer ${KEY}`)
  })

  it('reads the site theme', async () => {
    const theme = {
      light: { primary: 'rgb(10 10 10)' },
      dark: null,
      defaultAppearance: 'light',
      radius: '0.75rem',
      fonts: { heading: 'Inter', body: 'Inter' },
      fontStylesheetUrl: 'https://fonts.googleapis.com/css2?family=Inter&display=swap',
    }
    const { fetch, calls } = makeFetch([jsonResponse({ data: theme })])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    expect(await mp.site.theme()).toEqual(theme as never)
    expect(calls[0]?.url).toBe('https://x.test/ext/v1/site/theme')
  })

  it('reads open booking times for a date range', async () => {
    const availability = {
      timezone: 'Europe/Istanbul',
      today: '2026-12-07',
      slotDuration: 30,
      isFullDay: false,
      bookableResourceId: null,
      weeklyHours: {
        mon: [
          { open: '10:00', close: '12:30' },
          { open: '13:30', close: '18:00' },
        ],
        tue: [{ open: '10:00', close: '18:00' }],
        wed: [{ open: '10:00', close: '18:00' }],
        thu: [{ open: '10:00', close: '18:00' }],
        fri: [{ open: '10:00', close: '18:00' }],
        sat: [{ open: '10:00', close: '14:00' }],
        sun: null,
      },
      days: [{ date: '2026-12-07', isOpen: true, slots: [{ time: '10:00', available: true }] }],
    } satisfies Availability
    const { fetch, calls } = makeFetch([jsonResponse({ data: availability })])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    expect(await mp.availability.list({ from: '2026-12-07', to: '2026-12-08' })).toEqual(
      availability,
    )
    expect(calls[0]?.url).toBe('https://x.test/ext/v1/availability?from=2026-12-07&to=2026-12-08')
  })

  it('opens a booking invite with the token in a header, never in the URL', async () => {
    const invite = {
      status: 'pending',
      greetingName: 'Ada',
      businessName: 'Acme',
      topic: 'Yearly review',
      durationMinutes: 30,
      locale: null,
      window: { from: '2026-12-07', to: '2026-12-20' },
      booking: null,
      availability: null,
    }
    const { fetch, calls } = makeFetch([jsonResponse({ data: invite })])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    expect(
      await mp.reservationInvites.get(INVITE_TOKEN, { from: '2026-12-07', to: '2026-12-13' }),
    ).toEqual(invite as never)
    expect(calls[0]?.url).toBe(
      'https://x.test/ext/v1/reservation-invites/current?from=2026-12-07&to=2026-12-13',
    )
    expect(calls[0]?.url).not.toContain(INVITE_TOKEN)
    const headers = calls[0]?.init.headers as Record<string, string>
    expect(headers['x-marcapony-invite-token']).toBe(INVITE_TOKEN)
  })

  it('books an invite time with the token header and an idempotency key', async () => {
    const booked = {
      status: 'booked',
      greetingName: 'Ada',
      businessName: 'Acme',
      topic: 'Yearly review',
      durationMinutes: 30,
      locale: null,
      window: { from: '2026-12-07', to: '2026-12-20' },
      booking: { date: '2026-12-08', time: '10:00', canChange: true },
      availability: null,
    }
    const { fetch, calls } = makeFetch([jsonResponse({ data: booked })])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const result = await mp.reservationInvites.book(
      INVITE_TOKEN,
      { date: '2026-12-08', time: '10:00' },
      { idempotencyKey: 'pick-1' },
    )
    expect(result.booking).toEqual({ date: '2026-12-08', time: '10:00', canChange: true })
    expect(calls[0]?.url).toBe('https://x.test/ext/v1/reservation-invites/current/book')
    expect(calls[0]?.init.method).toBe('POST')
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ date: '2026-12-08', time: '10:00' })
    const headers = calls[0]?.init.headers as Record<string, string>
    expect(headers['x-marcapony-invite-token']).toBe(INVITE_TOKEN)
    expect(headers['Idempotency-Key']).toBe('pick-1')
  })

  it('answers a malformed invite token as not found before any request and maps the invite errors', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ error: { code: 'invite_expired', message: 'expired' } }, 410),
      jsonResponse({ error: { code: 'slot_taken', message: 'taken' } }, 409),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    // A damaged link: empty, blank, or characters no header can carry.
    for (const bad of ['', ' ', 'ğ', 'short', 'a'.repeat(129), 'has space in the middle']) {
      await expect(mp.reservationInvites.get(bad)).rejects.toBeInstanceOf(NotFoundError)
      await expect(
        mp.reservationInvites.book(bad, { date: '2026-12-08', time: '10:00' }),
      ).rejects.toBeInstanceOf(NotFoundError)
    }
    expect(calls).toHaveLength(0)
    await expect(mp.reservationInvites.get(INVITE_TOKEN)).rejects.toBeInstanceOf(InviteExpiredError)
    const taken = await mp.reservationInvites
      .book(INVITE_TOKEN, { date: '2026-12-08', time: '10:00' })
      .catch((error: unknown) => error)
    expect(taken).toBeInstanceOf(ConflictError)
    expect((taken as ConflictError).code).toBe('slot_taken')
  })

  it('asks for an invite code once, without retrying, with the token in a header', async () => {
    const sent = { sentTo: 'a•••@a•••.com', expiresInSeconds: 600, resendAfterSeconds: 60 }
    const { fetch, calls } = makeFetch([
      jsonResponse({ data: sent }, 202),
      jsonResponse({ error: { code: 'verification_send_failed', message: 'down' } }, 503),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    expect(await mp.reservationInvites.requestCode(INVITE_TOKEN)).toEqual(sent)
    expect(calls[0]?.url).toBe('https://x.test/ext/v1/reservation-invites/current/verification')
    expect(calls[0]?.init.method).toBe('POST')
    const headers = calls[0]?.init.headers as Record<string, string>
    expect(headers['x-marcapony-invite-token']).toBe(INVITE_TOKEN)
    expect(headers['Idempotency-Key']).toBeUndefined()
    // A failed send is not retried: a retry could e-mail the customer twice.
    await expect(mp.reservationInvites.requestCode(INVITE_TOKEN)).rejects.toBeInstanceOf(
      ServerError,
    )
    expect(calls).toHaveLength(2)
  })

  it('maps the code limits and refusals of an invite', async () => {
    const { fetch } = makeFetch([
      jsonResponse({ error: { code: 'rate_limited', message: 'slow down' } }, 429, {
        'Retry-After': '42',
      }),
      jsonResponse(
        { error: { code: 'verification_unavailable', message: 'no address' } },
        409,
      ),
      jsonResponse({ error: { code: 'test_recipients_missing', message: 'none' } }, 409),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch, maxRetries: 0 })
    const limited = await mp.reservationInvites.requestCode(INVITE_TOKEN).catch((e: unknown) => e)
    expect(limited).toBeInstanceOf(RateLimitError)
    expect((limited as RateLimitError).retryAfter).toBe(42)
    const unavailable = await mp.reservationInvites
      .requestCode(INVITE_TOKEN)
      .catch((e: unknown) => e)
    expect(unavailable).toBeInstanceOf(ConflictError)
    expect((unavailable as ConflictError).code).toBe('verification_unavailable')
    const noRecipients = await mp.reservationInvites
      .requestCode(INVITE_TOKEN)
      .catch((e: unknown) => e)
    expect((noRecipients as ConflictError).code).toBe('test_recipients_missing')
  })

  it('checks an invite code and maps a wrong, used-up or missing code', async () => {
    const proof = { proof: 'Pq7Zt0p9mB7s1XyW4vN8aR2cE6uH5jLdQfGiOoTzPlM', expiresInSeconds: 1800 }
    const { fetch, calls } = makeFetch([
      jsonResponse({ data: proof }),
      jsonResponse(
        {
          error: {
            code: 'verification_code_invalid',
            message: 'wrong',
            fields: [{ field: 'code', message: 'The code is not right' }],
            details: { attemptsRemaining: 3 },
          },
        },
        422,
      ),
      jsonResponse({ error: { code: 'verification_code_exhausted', message: 'used' } }, 409),
      jsonResponse({ error: { code: 'verification_code_expired', message: 'none' } }, 410),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    expect(await mp.reservationInvites.checkCode(INVITE_TOKEN, '123456')).toEqual(proof)
    expect(calls[0]?.url).toBe(
      'https://x.test/ext/v1/reservation-invites/current/verification/check',
    )
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ code: '123456' })
    expect(calls[0]?.url).not.toContain('123456')

    const wrong = await mp.reservationInvites
      .checkCode(INVITE_TOKEN, '000000')
      .catch((e: unknown) => e)
    expect(wrong).toBeInstanceOf(InviteCodeInvalidError)
    expect((wrong as InviteCodeInvalidError).attemptsRemaining).toBe(3)
    await expect(mp.reservationInvites.checkCode(INVITE_TOKEN, '000000')).rejects.toBeInstanceOf(
      InviteCodeExpiredError,
    )
    await expect(mp.reservationInvites.checkCode(INVITE_TOKEN, '000000')).rejects.toBeInstanceOf(
      InviteCodeExpiredError,
    )
    expect(calls).toHaveLength(4)
  })

  it('sends the proof with a booking and leaves a malformed one out', async () => {
    const proof = 'Pq7Zt0p9mB7s1XyW4vN8aR2cE6uH5jLdQfGiOoTzPlM'
    const booked = {
      status: 'booked',
      greetingName: 'Ada',
      businessName: 'Acme',
      topic: 'Yearly review',
      durationMinutes: 30,
      locale: null,
      window: { from: '2026-12-07', to: '2026-12-20' },
      booking: { date: '2026-12-08', time: '10:00', canChange: true },
      availability: null,
      verification: { required: true, sentTo: 'a•••@a•••.com' },
    }
    const { fetch, calls } = makeFetch([
      jsonResponse({ data: booked }),
      jsonResponse({ error: { code: 'verification_required', message: 'code first' } }, 403),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    await mp.reservationInvites.book(
      INVITE_TOKEN,
      { date: '2026-12-08', time: '10:00' },
      { idempotencyKey: 'pick-1', proof },
    )
    const headers = calls[0]?.init.headers as Record<string, string>
    expect(headers['x-marcapony-invite-proof']).toBe(proof)
    expect(headers['x-marcapony-invite-token']).toBe(INVITE_TOKEN)
    expect(calls[0]?.url).not.toContain(proof)

    const refused = await mp.reservationInvites
      .book(INVITE_TOKEN, { date: '2026-12-08', time: '10:00' }, { proof: 'not a proof' })
      .catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(VerificationRequiredError)
    expect((refused as VerificationRequiredError).status).toBe(403)
    const second = calls[1]?.init.headers as Record<string, string>
    expect(second['x-marcapony-invite-proof']).toBeUndefined()
  })

  it('answers a malformed token as not found for the code calls, without a request', async () => {
    const { fetch, calls } = makeFetch([])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    await expect(mp.reservationInvites.requestCode('short')).rejects.toBeInstanceOf(NotFoundError)
    await expect(mp.reservationInvites.checkCode('', '123456')).rejects.toBeInstanceOf(
      NotFoundError,
    )
    expect(calls).toHaveLength(0)
  })

  it('reads the business record in one locale', async () => {
    const business = {
      accountId: 'a1',
      locale: 'tr',
      defaultLocale: 'en',
      locales: ['tr'],
      name: 'Acme',
      title: null,
      summary: 'Bakes bread',
      intro: null,
      description: null,
      notes: null,
      tone: 'friendly',
      timezone: 'Europe/Istanbul',
      domain: 'acme.test',
      siteUrl: 'https://acme.test',
      logoUrl: null,
      contact: { phone: null, email: 'hi@acme.test', address: null },
      social: [{ label: 'Instagram', url: 'https://instagram.com/acme' }],
      faqs: [],
    }
    const { fetch, calls } = makeFetch([
      jsonResponse({ data: business }),
      jsonResponse({ data: business }),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    expect(await mp.business.get({ locale: 'tr' })).toEqual(business as never)
    expect(calls[0]?.url).toBe('https://x.test/ext/v1/business?locale=tr')
    await mp.business.get()
    expect(calls[1]?.url).toBe('https://x.test/ext/v1/business')
  })

  it('surfaces a locale the site does not serve as a validation error', async () => {
    const { fetch } = makeFetch([
      jsonResponse(
        {
          error: {
            code: 'validation_failed',
            message: 'Validation failed',
            fields: [{ field: 'locale', message: 'The site does not serve this locale' }],
          },
        },
        400,
      ),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const err = await mp.business.get({ locale: 'xx' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ValidationError)
    expect((err as ValidationError).status).toBe(400)
    expect((err as ValidationError).fields[0]?.field).toBe('locale')
  })

  it('serializes list params and returns data + meta', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ data: [], meta: { page: 2, perPage: 10, total: 0 } }),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const page = await mp.products.list({ page: 2, perPage: 10, category: 'tours' })
    expect(page.meta).toEqual({ page: 2, perPage: 10, total: 0 })
    expect(calls[0]?.url).toBe('https://x.test/ext/v1/products?page=2&perPage=10&category=tours')
  })

  it('passes the Idempotency-Key on creates', async () => {
    const { fetch, calls } = makeFetch([jsonResponse({ data: { id: 'pl1' } }, 201)])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    await mp.paymentLinks.create(
      { title: 'Transfer', amount: 80, currency: 'EUR' },
      { idempotencyKey: 'req-1' },
    )
    const headers = calls[0]?.init.headers as Record<string, string>
    expect(headers['Idempotency-Key']).toBe('req-1')
    expect(headers['Content-Type']).toBe('application/json')
  })

  it('maps the closed error codes to typed classes', async () => {
    const { fetch } = makeFetch([
      jsonResponse(
        {
          error: { code: 'insufficient_scope', message: 'This key lacks the "orders:write" scope' },
        },
        403,
      ),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const err = await mp.orders.list().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(InsufficientScopeError)
    expect((err as InsufficientScopeError).status).toBe(403)
    // The message alone must identify the failing request — integrators
    // often log nothing else.
    expect((err as InsufficientScopeError).message).toBe(
      'GET /orders → 403 insufficient_scope: This key lacks the "orders:write" scope',
    )
    expect((err as InsufficientScopeError).scope).toBe('orders:write')
  })

  it('names the missing scope from details first, and null when the answer has none', async () => {
    const { fetch } = makeFetch([
      jsonResponse(
        {
          error: {
            code: 'insufficient_scope',
            message: 'This key lacks the "orders:write" scope',
            details: { scope: 'availability:read' },
          },
        },
        403,
      ),
      jsonResponse({ error: { code: 'insufficient_scope', message: 'Not allowed' } }, 403),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const fromDetails = await mp.orders.list().catch((e: unknown) => e)
    expect((fromDetails as InsufficientScopeError).scope).toBe('availability:read')
    const unnamed = await mp.orders.list().catch((e: unknown) => e)
    expect(unnamed).toBeInstanceOf(InsufficientScopeError)
    expect((unnamed as InsufficientScopeError).scope).toBeNull()
  })

  it('raises ScopePendingError for a scope waiting for the owner, still an InsufficientScopeError', async () => {
    const { fetch } = makeFetch([
      jsonResponse(
        {
          error: {
            code: 'insufficient_scope',
            message: 'This key lacks the "customers:read" scope',
            details: { scope: 'customers:read', pending: true },
          },
        },
        403,
      ),
      jsonResponse(
        {
          error: {
            code: 'insufficient_scope',
            message: 'This key lacks the "customers:read" scope',
            details: { scope: 'customers:read' },
          },
        },
        403,
      ),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const pending = await mp.orders.list().catch((e: unknown) => e)
    expect(pending).toBeInstanceOf(ScopePendingError)
    expect(pending).toBeInstanceOf(InsufficientScopeError)
    expect((pending as ScopePendingError).scope).toBe('customers:read')
    expect((pending as ScopePendingError).code).toBe('insufficient_scope')
    const missing = await mp.orders.list().catch((e: unknown) => e)
    expect(missing).toBeInstanceOf(InsufficientScopeError)
    expect(missing).not.toBeInstanceOf(ScopePendingError)
  })

  it('surfaces validation fields', async () => {
    const { fetch } = makeFetch([
      jsonResponse(
        {
          error: {
            code: 'validation_failed',
            message: 'Invalid request payload',
            fields: [{ field: 'customerEmail', message: 'Invalid email' }],
          },
        },
        400,
      ),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const err = await mp.reservations
      .create({
        customerName: 'A',
        customerEmail: 'bad',
        requestedDate: '2026-08-01',
        requestedTime: '10:00',
      })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ValidationError)
    expect((err as ValidationError).fields[0]?.field).toBe('customerEmail')
    expect((err as ValidationError).message).toBe(
      'POST /reservations → 400 validation_failed: Invalid request payload [customerEmail: Invalid email]',
    )
  })

  it('retries GETs on 5xx', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ error: { code: 'server_error', message: 'boom' } }, 500),
      jsonResponse({ data: [] }),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const regions = await mp.regions.list()
    expect(regions).toEqual([])
    expect(calls.length).toBe(2)
  })

  it('does NOT retry a POST without an idempotency key', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ error: { code: 'server_error', message: 'boom' } }, 500),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const err = await mp.customers.create({ name: 'A', email: 'a@b.co' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(calls.length).toBe(1)
  })

  it('retries a POST when an idempotency key makes it safe', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ error: { code: 'server_error', message: 'boom' } }, 500),
      jsonResponse({ data: { id: 'c1' } }, 201),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const customer = await mp.customers.create(
      { name: 'A', email: 'a@b.co' },
      { idempotencyKey: 'req-2' },
    )
    expect((customer as { id: string }).id).toBe('c1')
    expect(calls.length).toBe(2)
  })

  it('4xx errors never retry', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ error: { code: 'not_found', message: 'Product not found' } }, 404),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const err = await mp.products.get('nope').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NotFoundError)
    expect(calls.length).toBe(1)
  })

  // Anything in front of /ext/v1 (proxy, gateway, CDN) answers with a body that
  // has no envelope; the status still has to pick the right error class.
  it('classifies an envelope-less error body by its status', async () => {
    const { fetch } = makeFetch([new Response('<html>Not Found</html>', { status: 404 })])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const err = await mp.products.get('nope').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NotFoundError)
  })

  it('raises rather than sleeping when Retry-After exceeds the cap', async () => {
    const { fetch, calls } = makeFetch([
      new Response('<html>Too Many Requests</html>', {
        status: 429,
        headers: { 'Retry-After': '3600' },
      }),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const started = Date.now()
    const err = await mp.products.list().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RateLimitError)
    expect((err as RateLimitError).retryAfter).toBe(3600)
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(calls.length).toBe(1)
  })

  it('does not resolve a 2xx whose body is not valid JSON', async () => {
    const { fetch, calls } = makeFetch([
      new Response('{"data": tru', { status: 200 }),
      new Response('{"data": tru', { status: 200 }),
      new Response('{"data": tru', { status: 200 }),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const err = await mp.products.list().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServerError)
    expect(calls.length).toBe(3)
  })

  it('refuses a secret key in a browser unless explicitly allowed', () => {
    const g = globalThis as { document?: unknown }
    g.document = {}
    try {
      expect(() => createClient({ apiKey: KEY })).toThrow(/browser/)
      expect(() => createClient({ apiKey: KEY, dangerouslyAllowBrowser: true })).not.toThrow()
    } finally {
      delete g.document
    }
  })

  // A Web/Service Worker has no `window` but still ships in a public bundle.
  it('refuses a secret key in a worker that has no window', () => {
    const g = globalThis as { importScripts?: unknown }
    g.importScripts = (): void => {}
    try {
      expect(() => createClient({ apiKey: KEY })).toThrow(/browser/)
    } finally {
      delete g.importScripts
    }
  })

  it('does not treat a bare `window` global as a browser', () => {
    const g = globalThis as { window?: unknown }
    g.window = {}
    try {
      expect(() => createClient({ apiKey: KEY })).not.toThrow()
    } finally {
      delete g.window
    }
  })
})

describe('product management', () => {
  it('addresses each product operation at the path the surface publishes', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ data: [], meta: { page: 1, perPage: 50, total: 0 } }),
      jsonResponse({ data: { id: 'p1' } }, 201),
      jsonResponse({ data: { id: 'p1' } }),
      jsonResponse({ data: { id: 'p1' } }),
      jsonResponse({ data: { id: 'p1' } }),
      jsonResponse({ data: [] }),
      jsonResponse({ data: [] }),
      jsonResponse({ data: [] }),
      jsonResponse({ data: { id: 'p1', deleted: true } }),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })

    await mp.products.list({ status: ProductStatus.Draft, createdVia: 'sdk', search: 'kupa' })
    await mp.products.create({ name: 'Kupa', price: 120 }, { idempotencyKey: 'k-1' })
    await mp.products.update('p1', { stock: 4 })
    await mp.products.publish('p1')
    await mp.products.unpublish('p1')
    await mp.products.variants('p1')
    await mp.products.setVariants('p1', { combinations: [{ valueIds: ['v1'], price: 10 }] })
    await mp.variantTypes.list()
    await mp.products.delete('p1')

    expect(calls[0]?.url).toBe('https://x.test/ext/v1/products?status=1&createdVia=sdk&search=kupa')
    expect(calls[1]?.init.method).toBe('POST')
    expect(calls[1]?.url).toBe('https://x.test/ext/v1/products')
    expect(calls[2]?.init.method).toBe('PATCH')
    expect(calls[2]?.init.body).toBe(JSON.stringify({ stock: 4 }))
    expect(calls[3]?.url).toBe('https://x.test/ext/v1/products/p1/publish')
    expect(calls[4]?.url).toBe('https://x.test/ext/v1/products/p1/unpublish')
    expect(calls[5]?.url).toBe('https://x.test/ext/v1/products/p1/variants')
    expect(calls[6]?.init.method).toBe('PUT')
    expect(calls[6]?.url).toBe('https://x.test/ext/v1/products/p1/variants')
    expect(calls[7]?.url).toBe('https://x.test/ext/v1/variant-types')
    expect(calls[8]?.init.method).toBe('DELETE')
  })
})

describe('product management for a team member', () => {
  it('sends the member identity with product calls', async () => {
    const { fetch, calls } = makeFetch([jsonResponse({ data: { id: 'p1' } }, 201)])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const request = new Request('https://app.test/', {
      headers: { 'x-marcapony-identity': 'token-1' },
    })
    await mp.forRequest(request).products.create({ name: 'Kupa' })
    expect(calls[0]?.url).toBe('https://x.test/ext/v1/products')
    expect(new Headers(calls[0]?.init.headers).get('x-marcapony-identity')).toBe('token-1')
  })
})

describe('blog and media resources', () => {
  it('addresses each post operation at the path the surface publishes', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ data: [], meta: { page: 1, perPage: 50, total: 0 } }),
      jsonResponse({ data: { id: 'p1' } }),
      jsonResponse({ data: { id: 'p1' } }),
      jsonResponse({ data: { id: 'p1' } }),
      jsonResponse({ data: { id: 'p1' } }),
      jsonResponse({ data: { success: true } }),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })

    await mp.posts.list({ published: 'true', kind: 'event' })
    await mp.posts.create({ title: 't', content: '<p>c</p>' })
    await mp.posts.update('p1', { title: 't2', content: '<p>c</p>' })
    await mp.posts.publish('p1')
    await mp.posts.unpublish('p1')
    await mp.posts.delete('p1', { deleteTranslations: true })

    expect(calls[0]?.url).toBe('https://x.test/ext/v1/posts?published=true&kind=event')
    expect(calls[1]?.init.method).toBe('POST')
    expect(calls[2]?.init.method).toBe('PATCH')
    expect(calls[3]?.url).toBe('https://x.test/ext/v1/posts/p1/publish')
    expect(calls[4]?.url).toBe('https://x.test/ext/v1/posts/p1/unpublish')
    // The surface's first DELETE — the transport had no such verb before it.
    expect(calls[5]?.init.method).toBe('DELETE')
    expect(calls[5]?.url).toBe('https://x.test/ext/v1/posts/p1?deleteTranslations=true')
  })

  it('sends a translation create to the post it translates, not to /posts', async () => {
    const { fetch, calls } = makeFetch([jsonResponse({ data: { id: 'p2' } })])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    const created = await mp.posts.createTranslation('p1', {
      locale: 'en',
      title: 't',
      content: '<p>c</p>',
    })
    expect(calls[0]?.url).toBe('https://x.test/ext/v1/posts/p1/translations')
    // The translation is its own post: the id it answers with is not the one
    // that was addressed.
    expect((created as { id: string }).id).toBe('p2')
  })

  it('reaches authors, categories and media at their own paths', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ data: [] }),
      jsonResponse({ data: { id: 'a1' } }),
      jsonResponse({ data: [] }),
      jsonResponse({ data: { id: 'c2' } }),
      jsonResponse({ data: [], meta: { page: 1, perPage: 50, total: 0 } }),
      jsonResponse({ data: { id: 'asset-1' } }),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })

    await mp.blogAuthors.list()
    await mp.blogAuthors.delete('a1')
    await mp.blogCategories.list({ locale: 'tr' })
    await mp.blogCategories.createTranslation('c1', { locale: 'en', name: 'News' })
    await mp.media.list({ fileType: 'image' })
    await mp.media.upload({ url: 'https://cdn.example.com/a.webp' })

    expect(calls[0]?.url).toBe('https://x.test/ext/v1/blog-authors')
    expect(calls[1]?.init.method).toBe('DELETE')
    expect(calls[2]?.url).toBe('https://x.test/ext/v1/blog-categories?locale=tr')
    expect(calls[3]?.url).toBe('https://x.test/ext/v1/blog-categories/c1/translation')
    expect(calls[4]?.url).toBe('https://x.test/ext/v1/media?fileType=image')
    expect(calls[5]?.init.method).toBe('POST')
  })

  it('passes an idempotency key through the blog and media creates', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ data: { id: 'p1' } }),
      jsonResponse({ data: { id: 'asset-1' } }),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: 'https://x.test/ext/v1', fetch })
    await mp.posts.create({ title: 't', content: 'c' }, { idempotencyKey: 'k1' })
    await mp.media.upload({ url: 'https://cdn.example.com/a.webp' }, { idempotencyKey: 'k2' })

    const header = (i: number): string | undefined =>
      (calls[i]?.init.headers as Record<string, string> | undefined)?.['Idempotency-Key']
    expect(header(0)).toBe('k1')
    expect(header(1)).toBe('k2')
  })
})

describe('events', () => {
  const BASE = 'https://x.test/ext/v1'

  it('emits a declared event with its data and returns the stored id', async () => {
    const { fetch, calls } = makeFetch([jsonResponse({ data: { id: 'evt_1' } }, 201)])
    const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
    const emitted = await mp.events.emit('prize_won', { prize: '10% off', couponCode: 'X7K2' })
    expect(emitted).toEqual({ id: 'evt_1' })
    expect(calls[0]?.url).toBe(`${BASE}/events`)
    expect(calls[0]?.init.method).toBe('POST')
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      event: 'prize_won',
      data: { prize: '10% off', couponCode: 'X7K2' },
    })
    const headers = calls[0]?.init.headers as Record<string, string>
    expect(headers.Authorization).toBe(`Bearer ${KEY}`)
    expect(headers['x-marcapony-identity']).toBeUndefined()
    expect(headers['x-marcapony-chain']).toBeUndefined()
  })

  it('sends an empty data object when the event carries nothing', async () => {
    const { fetch, calls } = makeFetch([jsonResponse({ data: { id: 'evt_2' } }, 201)])
    const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
    await mp.events.emit('wheel_opened')
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ event: 'wheel_opened', data: {} })
  })

  it('hands an ignored test emit to the caller instead of throwing', async () => {
    const { fetch } = makeFetch([jsonResponse({ data: { ignored: 'test' } }, 202)])
    const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
    const emitted = await mp.events.emit('prize_won', { prize: 'x' })
    expect(emitted).toEqual({ ignored: 'test' })
    expect(emitted.id).toBeUndefined()
  })

  it('sends the idempotency key, so a retried emit counts once', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ error: { code: 'server_error', message: 'x' } }, 503),
      jsonResponse({ data: { id: 'evt_3' } }, 201),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
    const emitted = await mp.events.emit('prize_won', {}, { idempotencyKey: 'spin-42' })
    expect(emitted).toEqual({ id: 'evt_3' })
    expect(calls).toHaveLength(2)
    for (const call of calls) {
      expect((call.init.headers as Record<string, string>)['Idempotency-Key']).toBe('spin-42')
    }
  })

  it('raises an undeclared event or field as a validation error', async () => {
    const { fetch } = makeFetch([
      jsonResponse(
        {
          error: {
            code: 'validation_failed',
            message: 'Unknown field',
            fields: [{ field: 'data.colour', message: 'not declared' }],
          },
        },
        422,
      ),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
    const failure = await mp.events.emit('prize_won', { colour: 'red' }).catch((err) => err)
    expect(failure).toBeInstanceOf(ValidationError)
    expect((failure as ValidationError).fields).toEqual([
      { field: 'data.colour', message: 'not declared' },
    ])
  })

  it('is not on the client of a signed-in person, nor in the browser module', async () => {
    const { fetch } = makeFetch([])
    const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
    const scoped = mp.forRequest(
      new Request('https://app.test/', { headers: { 'x-marcapony-identity': 'a.b.c' } }),
    )
    expect('events' in scoped).toBe(false)
    const browser = await import('../browser')
    expect('events' in browser).toBe(false)
    expect('events' in browser.auth).toBe(false)
  })
})

describe('events errors', () => {
  const BASE = 'https://x.test/ext/v1'

  it('raises a used-up daily quota at once, without a retry', async () => {
    const { fetch, calls } = makeFetch([
      jsonResponse({ error: { code: 'event_quota', message: 'Daily event limit reached' } }, 429),
    ])
    const mp = createClient({ apiKey: KEY, baseUrl: BASE, fetch })
    const failure = await mp.events
      .emit('prize_won', {}, { idempotencyKey: 'spin-43' })
      .catch((err) => err)
    expect(failure).toBeInstanceOf(RateLimitError)
    expect((failure as RateLimitError).code).toBe('event_quota')
    expect(calls).toHaveLength(1)
  })
})
