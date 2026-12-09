import { describe, expect, it } from 'bun:test'
import {
  ActionError,
  actionsHandler,
  createClient,
  type ActionContext,
  type ActionHandler,
} from '../index'

const APP = 'app-1'
const BASE = 'https://api.test/ext/v1'
const ORIGIN = 'https://wheel.example'
const JWKS_URL = 'https://api.test/.well-known/marcapony-identity-keys.json'

function b64url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function keyPair(): Promise<CryptoKeyPair> {
  return (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair
}

async function sign(
  pair: CryptoKeyPair,
  claims: Record<string, unknown>,
  kid = 'k1',
): Promise<string> {
  const input = `${b64url(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid }))}.${b64url(JSON.stringify(claims))}`
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    pair.privateKey,
    new TextEncoder().encode(input),
  )
  return `${input}.${b64url(new Uint8Array(sig))}`
}

async function bodyHash(body: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
  return b64url(new Uint8Array(digest))
}

type Call = { url: string; method: string; body: unknown; headers: Record<string, string> }

/** A client whose platform serves the key set and answers every other call with `respond`. */
async function platform(
  pair: CryptoKeyPair,
  respond: (call: Call) => Response = () =>
    new Response(JSON.stringify({ data: { id: 'evt_1' } }), { status: 201 }),
) {
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey
  const calls: Call[] = []
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url) === JWKS_URL) {
      return new Response(JSON.stringify({ keys: [{ ...jwk, kid: 'k1' }] }), { status: 200 })
    }
    const call: Call = {
      url: String(url),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      headers: (init?.headers ?? {}) as Record<string, string>,
    }
    calls.push(call)
    return respond(call)
  }) as typeof globalThis.fetch
  const mp = createClient({ apiKey: 'mpk_x', baseUrl: BASE, appId: APP, fetch: fetchImpl })
  return { mp, calls }
}

interface CallOptions {
  action?: string
  /** The action the token names; the path's action when omitted. */
  tokenAction?: string
  body?: Record<string, unknown>
  /** The exact bytes sent, when they must differ from the signed body. */
  sentBody?: string
  claims?: Record<string, unknown>
  /** The whole token, in place of a signed action token. */
  token?: string | null
  headers?: Record<string, string>
  method?: string
  path?: string
}

const BODY = {
  input: { customerEmail: 'a@b.co', points: 50 },
  caller: 'automation',
  context: { automationId: 'aut_1', runId: 'run_1' },
}

function actionClaims(over: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000)
  return {
    iss: 'https://api.test',
    aud: `app-action:${APP}`,
    act: 'add_points',
    clr: 'automation',
    iat: now,
    exp: now + 60,
    jti: crypto.randomUUID(),
    ...over,
  }
}

function identityClaims(over: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000)
  return {
    aud: `app:${APP}`,
    sub: 'u1',
    kind: 'member',
    email: 'ada@team.co',
    perm: ['points.manage'],
    iat: now,
    exp: now + 120,
    ...over,
  }
}

async function actionRequest(pair: CryptoKeyPair, options: CallOptions = {}): Promise<Request> {
  const action = options.action ?? 'add_points'
  const body = JSON.stringify(options.body ?? BODY)
  const token =
    options.token !== undefined
      ? options.token
      : await sign(
          pair,
          actionClaims({
            act: options.tokenAction ?? action,
            clr: (options.body ?? BODY).caller,
            bh: await bodyHash(body),
            ...options.claims,
          }),
        )
  const method = options.method ?? 'POST'
  return new Request(`${ORIGIN}${options.path ?? `/_actions/${action}`}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { 'x-marcapony-action': token } : {}),
      ...options.headers,
    },
    body: method === 'POST' ? (options.sentBody ?? body) : undefined,
  })
}

async function setup(
  actions: Record<string, ActionHandler>,
  respond?: (call: Call) => Response,
  basePath?: string,
) {
  const pair = await keyPair()
  const { mp, calls } = await platform(pair, respond)
  const handler = actionsHandler(mp, { actions, ...(basePath ? { basePath } : {}) })
  return { pair, mp, calls, handler }
}

async function errorOf(response: Response): Promise<{ status: number; code: string }> {
  const body = (await response.json()) as { error: { code: string; message: string } }
  expect(typeof body.error.message).toBe('string')
  return { status: response.status, code: body.error.code }
}

describe('actionsHandler', () => {
  it('runs the handler of a verified call and answers its output', async () => {
    const seen: Array<{ input: Record<string, unknown>; ctx: ActionContext }> = []
    const { pair, handler } = await setup({
      add_points: (input, ctx) => {
        seen.push({ input, ctx })
        return { balance: 150 }
      },
    })
    const response = await handler(await actionRequest(pair))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ output: { balance: 150 } })
    expect(seen).toHaveLength(1)
    expect(seen[0]?.input).toEqual({ customerEmail: 'a@b.co', points: 50 })
    expect(seen[0]?.ctx).toMatchObject({
      action: 'add_points',
      caller: 'automation',
      member: null,
      automationId: 'aut_1',
      runId: 'run_1',
    })
  })

  it('answers an empty output when the handler returns nothing', async () => {
    const { pair, handler } = await setup({ add_points: async () => {} })
    const response = await handler(await actionRequest(pair))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ output: {} })
  })

  it('answers on its own base path', async () => {
    const { pair, handler } = await setup(
      { add_points: () => ({ ok: true }) },
      undefined,
      '/hooks/actions/',
    )
    const mounted = await handler(await actionRequest(pair, { path: '/hooks/actions/add_points' }))
    expect(mounted.status).toBe(200)
    const elsewhere = await handler(await actionRequest(pair))
    expect(await errorOf(elsewhere)).toEqual({ status: 404, code: 'not_found' })
  })

  it('refuses a call without a token, with a forged one, or one signed for another app', async () => {
    let ran = 0
    const { pair, handler } = await setup({
      add_points: () => {
        ran++
      },
    })
    const refused = { status: 401, code: 'invalid_action_token' }
    expect(await errorOf(await handler(await actionRequest(pair, { token: null })))).toEqual(
      refused,
    )
    expect(await errorOf(await handler(await actionRequest(pair, { token: 'a.b.c' })))).toEqual(
      refused,
    )
    expect(await errorOf(await handler(await actionRequest(await keyPair())))).toEqual(refused)
    expect(
      await errorOf(
        await handler(await actionRequest(pair, { claims: { aud: 'app-action:other' } })),
      ),
    ).toEqual(refused)
    expect(ran).toBe(0)
  })

  it('refuses a token for another action', async () => {
    const { pair, handler } = await setup({ add_points: () => ({}), remove_points: () => ({}) })
    const response = await handler(
      await actionRequest(pair, { action: 'remove_points', tokenAction: 'add_points' }),
    )
    expect(await errorOf(response)).toEqual({ status: 401, code: 'invalid_action_token' })
  })

  it('refuses a body that is not the one the token was signed for', async () => {
    let ran = 0
    const { pair, handler } = await setup({
      add_points: () => {
        ran++
      },
    })
    const tampered = JSON.stringify({ ...BODY, input: { ...BODY.input, points: 5000 } })
    const response = await handler(await actionRequest(pair, { sentBody: tampered }))
    expect(await errorOf(response)).toEqual({ status: 401, code: 'invalid_action_token' })
    // The same values with other bytes are another body.
    const respaced = JSON.stringify(BODY, null, 2)
    const second = await handler(await actionRequest(pair, { sentBody: respaced }))
    expect(await errorOf(second)).toEqual({ status: 401, code: 'invalid_action_token' })
    const missing = await handler(await actionRequest(pair, { claims: { bh: undefined } }))
    expect(await errorOf(missing)).toEqual({ status: 401, code: 'invalid_action_token' })
    expect(ran).toBe(0)
  })

  it('refuses an expired token and one from the future, within the clock skew', async () => {
    const { pair, handler } = await setup({ add_points: () => ({}) })
    const now = Math.floor(Date.now() / 1000)
    const expired = await handler(
      await actionRequest(pair, { claims: { iat: now - 120, exp: now - 60 } }),
    )
    expect(await errorOf(expired)).toEqual({ status: 401, code: 'invalid_action_token' })
    const early = await handler(
      await actionRequest(pair, { claims: { iat: now + 600, exp: now + 660 } }),
    )
    expect(await errorOf(early)).toEqual({ status: 401, code: 'invalid_action_token' })
    const noExpiry = await handler(await actionRequest(pair, { claims: { exp: undefined } }))
    expect(await errorOf(noExpiry)).toEqual({ status: 401, code: 'invalid_action_token' })
    // Two seconds past its end is inside the five seconds a clock may be off.
    const justPast = await handler(
      await actionRequest(pair, { claims: { iat: now - 62, exp: now - 2 } }),
    )
    expect(justPast.status).toBe(200)
  })

  it('refuses a caller the token does not name', async () => {
    const { pair, handler } = await setup({ add_points: () => ({}) })
    const mismatch = await handler(await actionRequest(pair, { claims: { clr: 'agent' } }))
    expect(await errorOf(mismatch)).toEqual({ status: 401, code: 'invalid_action_token' })
    const unknown = await handler(
      await actionRequest(pair, {
        body: { ...BODY, caller: 'customer' },
      }),
    )
    expect(await errorOf(unknown)).toEqual({ status: 401, code: 'invalid_action_token' })
  })

  it('never takes an identity token as an action token', async () => {
    let ran = 0
    const { pair, handler } = await setup({
      add_points: () => {
        ran++
      },
    })
    const body = JSON.stringify(BODY)
    const identity = await sign(
      pair,
      identityClaims({ act: 'add_points', clr: 'automation', bh: await bodyHash(body) }),
    )
    const response = await handler(await actionRequest(pair, { token: identity }))
    expect(await errorOf(response)).toEqual({ status: 401, code: 'invalid_action_token' })
    expect(ran).toBe(0)
  })

  it('never takes an action token as an identity token', async () => {
    const { pair, mp, handler } = await setup({ add_points: () => ({}) })
    const body = { ...BODY, caller: 'agent' }
    const action = await sign(
      pair,
      actionClaims({
        clr: 'agent',
        bh: await bodyHash(JSON.stringify(body)),
        sub: 'u1',
        kind: 'member',
        email: 'ada@team.co',
      }),
    )
    const asIdentity = new Request(`${ORIGIN}/`, { headers: { 'x-marcapony-identity': action } })
    expect(await mp.identity(asIdentity)).toBeNull()
    // The same token is a valid action token, so the audience alone kept it out.
    const identity = await sign(pair, identityClaims())
    const response = await handler(
      await actionRequest(pair, {
        body,
        token: action,
        headers: { 'x-marcapony-identity': identity },
      }),
    )
    expect(response.status).toBe(200)
    // In the identity header of a call it is refused too.
    const call = await handler(
      await actionRequest(pair, {
        body,
        token: action,
        headers: { 'x-marcapony-identity': action },
      }),
    )
    expect(await errorOf(call)).toEqual({ status: 401, code: 'invalid_identity' })
  })

  it('gives the handler the verified member of a call a person made', async () => {
    let member: ActionContext['member'] = null
    const { pair, handler } = await setup({
      add_points: (_input, ctx) => {
        member = ctx.member
        return {}
      },
    })
    const identity = await sign(pair, identityClaims())
    const response = await handler(
      await actionRequest(pair, {
        body: { ...BODY, caller: 'agent', context: {} },
        claims: { sub: 'u1' },
        headers: { 'x-marcapony-identity': identity },
      }),
    )
    expect(response.status).toBe(200)
    expect(member).toMatchObject({ sub: 'u1', kind: 'member', email: 'ada@team.co' })
    expect((member as ActionContext['member'])?.can('points.manage')).toBe(true)
  })

  it('refuses an identity that does not verify or is not a member', async () => {
    const { pair, handler } = await setup({ add_points: () => ({}) })
    const forged = await sign(await keyPair(), identityClaims())
    const customer = await sign(pair, identityClaims({ kind: 'customer' }))
    for (const identity of [forged, customer, 'not-a-token']) {
      const response = await handler(
        await actionRequest(pair, {
          body: { ...BODY, caller: 'agent' },
          claims: { sub: 'u1' },
          headers: { 'x-marcapony-identity': identity },
        }),
      )
      expect(await errorOf(response)).toEqual({ status: 401, code: 'invalid_identity' })
    }
  })

  it('answers a call for a member only when the action token names that member', async () => {
    const seen: Array<string | null> = []
    const { pair, handler } = await setup({
      add_points: (_input, ctx) => {
        seen.push(ctx.member?.sub ?? null)
        return {}
      },
    })
    const body = { ...BODY, caller: 'member' }
    const identity = await sign(pair, identityClaims())
    const refused = { status: 401, code: 'invalid_identity' }

    const matching = await handler(
      await actionRequest(pair, {
        body,
        claims: { sub: 'u1' },
        headers: { 'x-marcapony-identity': identity },
      }),
    )
    expect(matching.status).toBe(200)

    // Another member's valid identity beside a token that names u1.
    const other = await sign(pair, identityClaims({ sub: 'u2', email: 'bob@team.co' }))
    const differing = await handler(
      await actionRequest(pair, {
        body,
        claims: { sub: 'u1' },
        headers: { 'x-marcapony-identity': other },
      }),
    )
    expect(await errorOf(differing)).toEqual(refused)

    // The token names a member, and the identity was taken off the call.
    const stripped = await handler(await actionRequest(pair, { body, claims: { sub: 'u1' } }))
    expect(await errorOf(stripped)).toEqual(refused)

    // An identity put beside a token that names no one.
    const added = await handler(
      await actionRequest(pair, { body, headers: { 'x-marcapony-identity': identity } }),
    )
    expect(await errorOf(added)).toEqual(refused)

    expect(seen).toEqual(['u1'])
  })

  it('refuses a token whose member is not a user id', async () => {
    const { pair, handler } = await setup({ add_points: () => ({}) })
    for (const sub of ['', 7, null]) {
      const response = await handler(await actionRequest(pair, { claims: { sub } }))
      expect(await errorOf(response)).toEqual({ status: 401, code: 'invalid_action_token' })
    }
  })

  it('refuses an identity on a call an automation made, and takes a person call without one', async () => {
    let members: Array<ActionContext['member']> = []
    const { pair, handler } = await setup({
      add_points: (_input, ctx) => {
        members = [...members, ctx.member]
        return {}
      },
    })
    const identity = await sign(pair, identityClaims())
    const automation = await handler(
      await actionRequest(pair, { headers: { 'x-marcapony-identity': identity } }),
    )
    expect(await errorOf(automation)).toEqual({ status: 401, code: 'invalid_identity' })
    // An app that is not a team app has no member: the person call carries no identity.
    const agent = await handler(await actionRequest(pair, { body: { ...BODY, caller: 'agent' } }))
    expect(agent.status).toBe(200)
    expect(members).toEqual([null])
  })

  it('refuses a body over 64 KB before it looks at the token', async () => {
    let ran = 0
    const { pair, handler } = await setup({
      add_points: () => {
        ran++
      },
    })
    const large = JSON.stringify({ ...BODY, input: { note: 'x'.repeat(70_000) } })
    const signed = await handler(
      await actionRequest(pair, { sentBody: large, claims: { bh: await bodyHash(large) } }),
    )
    expect(await errorOf(signed)).toEqual({ status: 413, code: 'body_too_large' })
    const unsigned = await handler(await actionRequest(pair, { sentBody: large, token: null }))
    expect(await errorOf(unsigned)).toEqual({ status: 413, code: 'body_too_large' })
    expect(ran).toBe(0)
  })

  it('sends the chain depth back with what the handler emits', async () => {
    const { pair, calls, handler } = await setup({
      add_points: async (_input, ctx) => {
        const emitted = await ctx.mp.events.emit('points_added', { balance: 150 })
        return { eventId: emitted.id ?? null }
      },
    })
    const response = await handler(
      await actionRequest(pair, { headers: { 'x-marcapony-chain': '1' } }),
    )
    expect(await response.json()).toEqual({ output: { eventId: 'evt_1' } })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe(`${BASE}/events`)
    expect(calls[0]?.body).toEqual({ event: 'points_added', data: { balance: 150 } })
    expect(calls[0]?.headers['x-marcapony-chain']).toBe('1')
    expect(calls[0]?.headers.Authorization).toBe('Bearer mpk_x')
  })

  it('sends the call id back with what the handler emits, and drops a malformed one', async () => {
    const callId = '0b6f2c1e-6a43-4f8e-9d55-3f1d2a7c9e10'
    const { pair, mp, calls, handler } = await setup({
      add_points: async (_input, ctx) => {
        await ctx.mp.events.emit('points_added')
        return {}
      },
    })
    await handler(await actionRequest(pair, { headers: { 'x-marcapony-call': callId } }))
    await handler(await actionRequest(pair, { headers: { 'x-marcapony-call': 'not-a-call' } }))
    await handler(await actionRequest(pair))
    expect(calls[0]?.headers['x-marcapony-call']).toBe(callId)
    expect(calls[1]?.headers['x-marcapony-call']).toBeUndefined()
    expect(calls[2]?.headers['x-marcapony-call']).toBeUndefined()
    // The app's own client, outside the handler, never carries it.
    await mp.events.emit('points_added')
    expect(calls[3]?.headers['x-marcapony-call']).toBeUndefined()
  })

  it('keeps the chain depth on requests made as the member', async () => {
    const { pair, calls, handler } = await setup(
      {
        add_points: async (_input, ctx) => {
          await ctx.mp.forRequest(ctx.request).records('scores').list()
          return {}
        },
      },
      () => new Response(JSON.stringify({ data: [], meta: {} }), { status: 200 }),
    )
    const identity = await sign(pair, identityClaims())
    const response = await handler(
      await actionRequest(pair, {
        body: { ...BODY, caller: 'member' },
        claims: { sub: 'u1' },
        headers: { 'x-marcapony-chain': '2', 'x-marcapony-identity': identity },
      }),
    )
    expect(response.status).toBe(200)
    expect(calls[0]?.headers['x-marcapony-chain']).toBe('2')
    expect(calls[0]?.headers['x-marcapony-identity']).toBe(identity)
  })

  it('sends no chain header when the call carries none, or one that is not a depth', async () => {
    const { pair, mp, calls, handler } = await setup({
      add_points: async (_input, ctx) => {
        await ctx.mp.events.emit('points_added')
        return {}
      },
    })
    await handler(await actionRequest(pair))
    await handler(await actionRequest(pair, { headers: { 'x-marcapony-chain': '1; drop' } }))
    expect(calls).toHaveLength(2)
    for (const call of calls) expect(call.headers['x-marcapony-chain']).toBeUndefined()
    // The app's own client is untouched by a call that carried a depth.
    await handler(await actionRequest(pair, { headers: { 'x-marcapony-chain': '2' } }))
    await mp.events.emit('points_added')
    expect(calls[2]?.headers['x-marcapony-chain']).toBe('2')
    expect(calls[3]?.headers['x-marcapony-chain']).toBeUndefined()
  })

  it('answers the error shape for a refusal, a platform error and a crash', async () => {
    const { pair, handler } = await setup(
      {
        add_points: () => {
          throw new ActionError('unknown_customer', 'No customer has this e-mail', 404)
        },
        emit_undeclared: async (_input, ctx) => {
          await ctx.mp.events.emit('nope')
        },
        crash: () => {
          throw new Error('secret detail')
        },
        bad_output: () => 'done' as never,
      },
      () =>
        new Response(
          JSON.stringify({ error: { code: 'validation_failed', message: 'Unknown event' } }),
          { status: 422 },
        ),
    )
    const refused = await handler(await actionRequest(pair))
    expect(refused.status).toBe(404)
    expect(await refused.json()).toEqual({
      error: { code: 'unknown_customer', message: 'No customer has this e-mail' },
    })

    const platformError = await handler(await actionRequest(pair, { action: 'emit_undeclared' }))
    expect(platformError.status).toBe(502)
    expect(await platformError.json()).toEqual({
      error: { code: 'validation_failed', message: 'Unknown event' },
    })

    const originalError = console.error
    console.error = () => {}
    try {
      const crashed = await handler(await actionRequest(pair, { action: 'crash' }))
      expect(crashed.status).toBe(500)
      expect(await crashed.json()).toEqual({
        error: { code: 'action_failed', message: 'The action could not be completed' },
      })
      const badOutput = await handler(await actionRequest(pair, { action: 'bad_output' }))
      expect(await errorOf(badOutput)).toEqual({ status: 500, code: 'invalid_output' })
    } finally {
      console.error = originalError
    }
  })

  it('answers 404 for an action without a handler, only to a verified call', async () => {
    const { pair, handler } = await setup({ add_points: () => ({}) })
    const verified = await handler(await actionRequest(pair, { action: 'remove_points' }))
    expect(await errorOf(verified)).toEqual({ status: 404, code: 'unknown_action' })
    const unverified = await handler(
      await actionRequest(pair, { action: 'remove_points', token: null }),
    )
    expect(await errorOf(unverified)).toEqual({ status: 401, code: 'invalid_action_token' })
  })

  it('refuses other methods, other paths and a body without an input object', async () => {
    const { pair, handler } = await setup({ add_points: () => ({}) })
    const get = await handler(await actionRequest(pair, { method: 'GET' }))
    expect(await errorOf(get)).toEqual({ status: 405, code: 'method_not_allowed' })
    const nested = await handler(await actionRequest(pair, { path: '/_actions/add_points/x' }))
    expect(await errorOf(nested)).toEqual({ status: 404, code: 'not_found' })
    const noInput = await handler(
      await actionRequest(pair, { body: { caller: 'automation', context: {} } }),
    )
    expect(await errorOf(noInput)).toEqual({ status: 400, code: 'validation_failed' })
    const notJson = 'points=50'
    const text = await handler(
      await actionRequest(pair, { sentBody: notJson, claims: { bh: await bodyHash(notJson) } }),
    )
    expect(await errorOf(text)).toEqual({ status: 400, code: 'validation_failed' })
  })

  it('needs the client from createClient, with the app id, and real action names', async () => {
    const pair = await keyPair()
    const { mp } = await platform(pair)
    expect(() => actionsHandler({ ...mp }, { actions: {} })).toThrow('createClient')
    const withoutApp = createClient({ apiKey: 'mpk_x', baseUrl: BASE })
    expect(() => actionsHandler(withoutApp, { actions: {} })).toThrow('MARCAPONY_APP_ID')
    expect(() => actionsHandler(mp, { actions: { 'Add-Points': () => ({}) } })).toThrow(
      'not an action name',
    )
  })
})
