import { describe, expect, it } from 'bun:test'
import { auth, BrowserAuthError, createBrowserAuth, detectAppBase } from '../browser'

interface Call {
  url: string
  init: RequestInit
}

function stub(answer: (call: Call) => Response) {
  const calls: Call[] = []
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} }
    calls.push(call)
    return answer(call)
  }) as typeof globalThis.fetch
  return { calls, auth: createBrowserAuth({ fetch: fetchImpl }) }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

describe('browser auth', () => {
  it('reads the sign-in options from the app host', async () => {
    const { calls, auth: a } = stub(() => json({ emailCode: true, signUp: 'hosted', google: true }))
    expect(await a.options()).toEqual({
      emailCode: true,
      emailDelivery: 'both',
      signUp: 'hosted',
      google: true,
      signUpForm: null,
    })
    expect(calls[0]!.url).toBe('/_marcapony/auth/options')
    expect(calls[0]!.init.method).toBe('GET')
    expect(calls[0]!.init.credentials).toBe('same-origin')
    expect(calls[0]!.init.body).toBeUndefined()
  })

  it('treats an answer it does not understand as nothing offered', async () => {
    const { auth: a } = stub(() => json({ signUp: 'later' }))
    expect(await a.options()).toEqual({
      emailCode: false,
      emailDelivery: 'both',
      signUp: 'closed',
      google: false,
      signUpForm: null,
    })
  })

  it('sends a code as a same-origin JSON post', async () => {
    const { calls, auth: a } = stub(() => new Response(null, { status: 204 }))
    await a.sendCode('a@b.co', { locale: 'tr' })
    await a.sendCode('a@b.co')
    expect(calls[0]!.url).toBe('/_marcapony/auth/email-code/send')
    expect(calls[0]!.init.method).toBe('POST')
    expect(calls[0]!.init.credentials).toBe('same-origin')
    expect((calls[0]!.init.headers as Record<string, string>)['Content-Type']).toBe(
      'application/json',
    )
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      email: 'a@b.co',
      locale: 'tr',
      returnTo: '/',
    })
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ email: 'a@b.co', returnTo: '/' })
  })

  it('reads what the sign-in e-mail carries, and an unknown answer as both', async () => {
    for (const [given, read] of [
      ['code', 'code'],
      ['link', 'link'],
      ['both', 'both'],
      ['sms', 'both'],
      [undefined, 'both'],
    ] as const) {
      const { auth: a } = stub(() => json({ emailCode: true, emailDelivery: given, signUp: 'app' }))
      expect((await a.options()).emailDelivery).toBe(read)
    }
  })

  it('sends where the e-mailed link brings the visitor back to', async () => {
    const { calls, auth: a } = stub(() => new Response(null, { status: 204 }))
    await a.sendCode('a@b.co', { returnTo: '/#/case/7' })
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      email: 'a@b.co',
      returnTo: '/#/case/7',
    })
    for (const returnTo of [
      'case/7',
      '//evil.example/',
      '/\\evil.example/',
      '/a/../b',
      '/%2e%2e/b',
      '/a\nb',
      `/${'a'.repeat(2000)}`,
    ]) {
      await expect(a.sendCode('a@b.co', { returnTo })).rejects.toThrow(TypeError)
    }
    expect(calls).toHaveLength(1)
  })

  it('sends the page the visitor is on, with its hash, under a base', async () => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: { pathname: '/_apps/star-game/play', search: '?x=1', hash: '#/case/7' },
    })
    try {
      const { calls, auth: a } = stub(() => new Response(null, { status: 204 }))
      await a.sendCode('a@b.co')
      expect(calls[0]!.url).toBe('/_apps/star-game/_marcapony/auth/email-code/send')
      expect(JSON.parse(String(calls[0]!.init.body)).returnTo).toBe('/play?x=1#/case/7')
      Object.defineProperty(globalThis, 'location', {
        configurable: true,
        value: { pathname: '/play', search: `?q=${'a'.repeat(2000)}`, hash: '' },
      })
      await a.sendCode('a@b.co')
      expect(JSON.parse(String(calls[1]!.init.body)).returnTo).toBe('/')
    } finally {
      if (saved) Object.defineProperty(globalThis, 'location', saved)
      else delete (globalThis as { location?: unknown }).location
    }
  })

  it('waits until the visitor is signed in', async () => {
    let round = 0
    const { calls, auth: a } = stub(() => {
      round += 1
      if (round === 1) return json({ signedIn: false })
      if (round === 2) return new Response(null, { status: 503 })
      return json({ signedIn: true, email: 'a@b.co', name: null })
    })
    expect(await a.waitForSignIn({ intervalMs: 500 })).toEqual({
      signedIn: true,
      access: true,
      email: 'a@b.co',
      name: null,
      username: null,
    })
    expect(calls).toHaveLength(3)
    expect(calls.every((c) => c.url === '/_marcapony/auth/me')).toBe(true)
  })

  it('stops waiting for a new address whose sign-up asks for more', async () => {
    const { auth: a } = stub(() => json({ signedIn: false, needsProfile: true }))
    expect(await a.waitForSignIn({ intervalMs: 500 })).toEqual({
      signedIn: false,
      needsProfile: true,
    })
  })

  it('gives up after the timeout, and rejects when aborted', async () => {
    const { auth: a } = stub(() => json({ signedIn: false }))
    expect(await a.waitForSignIn({ intervalMs: 500, timeoutMs: 600 })).toEqual({
      signedIn: false,
    })
    const hung = createBrowserAuth({
      fetch: (() => new Promise<Response>(() => {})) as unknown as typeof globalThis.fetch,
    })
    expect(await hung.waitForSignIn({ intervalMs: 500, timeoutMs: 700 })).toEqual({
      signedIn: false,
    })
    const controller = new AbortController()
    const waiting = a.waitForSignIn({ signal: controller.signal })
    controller.abort(new Error('closed'))
    await expect(waiting).rejects.toThrow('closed')
    const already = new AbortController()
    already.abort(new Error('gone'))
    await expect(a.waitForSignIn({ signal: already.signal })).rejects.toThrow('gone')
  })

  it('answers signedIn for a correct code and false for a refused one', async () => {
    const good = stub(() => json({ signedIn: true }))
    expect(await good.auth.verifyCode('a@b.co', '123456')).toEqual({ signedIn: true })
    expect(good.calls[0]!.url).toBe('/_marcapony/auth/email-code/verify')
    expect(JSON.parse(String(good.calls[0]!.init.body))).toEqual({
      email: 'a@b.co',
      code: '123456',
    })

    const bad = stub(() => json({ signedIn: false }, 401))
    expect(await bad.auth.verifyCode('a@b.co', '000000')).toEqual({ signedIn: false })
  })

  it('answers false for a code that is not six digits, without a request', async () => {
    const { calls, auth: a } = stub(() => json({ signedIn: true }))
    for (const code of ['12a456', '12345', '1234567', '']) {
      expect(await a.verifyCode('a@b.co', code)).toEqual({ signedIn: false })
    }
    expect(calls).toEqual([])
    expect(await a.verifyCode('a@b.co', ' 123456 ')).toEqual({ signedIn: true })
    expect(JSON.parse(String(calls[0]!.init.body)).code).toBe('123456')
  })

  it('reads who is signed in', async () => {
    const anonymous = stub(() => json({ signedIn: false }))
    expect(await anonymous.auth.me()).toEqual({ signedIn: false })

    const named = stub(() => json({ signedIn: true, email: 'a@b.co', name: 'Ada' }))
    expect(await named.auth.me()).toEqual({
      signedIn: true,
      email: 'a@b.co',
      name: 'Ada',
      username: null,
      access: true,
    })

    const unnamed = stub(() => json({ signedIn: true, email: 'a@b.co' }))
    expect(await unnamed.auth.me()).toEqual({
      signedIn: true,
      email: 'a@b.co',
      name: null,
      username: null,
      access: true,
    })
  })

  it('reports a signed-in visitor the app was not given to', async () => {
    const refused = stub(() =>
      json({ signedIn: true, email: 'a@b.co', name: 'Ada', access: false }),
    )
    expect(await refused.auth.me()).toEqual({
      signedIn: true,
      email: 'a@b.co',
      name: 'Ada',
      access: false,
    })
  })

  it('keeps a visitor without access signed in, without their e-mail', async () => {
    const refused = stub(() => json({ signedIn: true, access: false }))
    expect(await refused.auth.me()).toEqual({ signedIn: true, access: false })
  })

  it('signs out with a JSON post', async () => {
    const { calls, auth: a } = stub(() => new Response(null, { status: 204 }))
    expect(await a.signOut()).toEqual({ portalSignedOut: false })
    expect(calls[0]!.url).toBe('/_marcapony/auth/sign-out')
    expect(calls[0]!.init.method).toBe('POST')
    expect(calls[0]!.init.body).toBe('{}')
  })

  it('says when signing out also ended the site account session', async () => {
    const ended = stub(() => json({ portalSignedOut: true }))
    expect(await ended.auth.signOut()).toEqual({ portalSignedOut: true })
    const kept = stub(() => json({ portalSignedOut: false }))
    expect(await kept.auth.signOut()).toEqual({ portalSignedOut: false })
    const other = stub(() => json({ ok: true }))
    expect(await other.auth.signOut()).toEqual({ portalSignedOut: false })
  })

  it('says when the site account session could not be ended from the app', async () => {
    const still = stub(() => json({ signedOut: false, reason: 'portal_session' }))
    expect(await still.auth.signOut()).toEqual({
      portalSignedOut: false,
      signedOut: false,
      reason: 'portal_session',
    })
  })

  it('throws when the site account could not be reached on sign-out', async () => {
    const down = stub(() => json({ error: 'unavailable' }, 503))
    const failure = await down.auth
      .signOut()
      .then(() => null)
      .catch((err: unknown) => err)
    expect(failure).toBeInstanceOf(BrowserAuthError)
    expect((failure as BrowserAuthError).status).toBe(503)
  })

  it('passes on where new visitors register when that is elsewhere', async () => {
    const elsewhere = stub(() =>
      json({
        emailCode: true,
        signUp: 'hosted',
        google: false,
        signUpUrl: 'https://accounts.example.com/register',
      }),
    )
    expect(await elsewhere.auth.options()).toEqual({
      emailCode: true,
      emailDelivery: 'both',
      signUp: 'hosted',
      google: false,
      signUpUrl: 'https://accounts.example.com/register',
      signUpForm: null,
    })
    const unsafe = stub(() => json({ signUp: 'hosted', signUpUrl: 'javascript:alert(1)' }))
    expect(await unsafe.auth.options()).toEqual({
      emailCode: false,
      emailDelivery: 'both',
      signUp: 'hosted',
      google: false,
      signUpForm: null,
    })
  })

  it('throws a typed error for an unexpected status', async () => {
    const { auth: a } = stub(() => new Response('nope', { status: 404 }))
    const failures = await Promise.all(
      [
        a.options(),
        a.sendCode('a@b.co'),
        a.verifyCode('a@b.co', '123456'),
        a.me(),
        a.signOut(),
      ].map((call) => call.then(() => null).catch((err: unknown) => err)),
    )
    for (const failure of failures) {
      expect(failure).toBeInstanceOf(BrowserAuthError)
      expect((failure as BrowserAuthError).status).toBe(404)
    }
  })

  it('builds the address of the full sign-in page', () => {
    expect(auth.signInUrl({ returnTo: '/play?level=2' })).toBe(
      '/_marcapony/sign-in?return=%2Fplay%3Flevel%3D2',
    )
    expect(auth.signInUrl({ returnTo: '/', provider: 'google' })).toBe(
      '/_marcapony/sign-in?return=%2F&provider=google',
    )
    // No page to read the address from outside a browser.
    expect(auth.signInUrl()).toBe('/_marcapony/sign-in?return=%2F')
  })

  it('refuses a return address that leaves the app', () => {
    for (const returnTo of ['https://evil.test/', '//evil.test', '/\\evil.test', 'play']) {
      expect(() => auth.signInUrl({ returnTo })).toThrow(TypeError)
    }
  })

  it('prefixes the routes with the address the app is served under', async () => {
    const calls: string[] = []
    const mounted = createBrowserAuth({
      base: '/_apps/game/',
      fetch: (async (url: string | URL | Request) => {
        calls.push(String(url))
        return json({ signedIn: false })
      }) as typeof globalThis.fetch,
    })
    await mounted.me()
    expect(calls[0]).toBe('/_apps/game/_marcapony/auth/me')
    expect(mounted.signInUrl({ returnTo: '/' })).toBe('/_apps/game/_marcapony/sign-in?return=%2F')
  })

  it('returns to the current page as a path inside the app', () => {
    const globals = globalThis as { location?: unknown }
    const before = globals.location
    const mounted = createBrowserAuth({ base: '/_apps/game' })
    try {
      globals.location = { pathname: '/_apps/game/play', search: '?level=2' }
      expect(mounted.signInUrl()).toBe('/_apps/game/_marcapony/sign-in?return=%2Fplay%3Flevel%3D2')
      expect(auth.signInUrl()).toBe('/_apps/game/_marcapony/sign-in?return=%2Fplay%3Flevel%3D2')
      globals.location = { pathname: '/_apps/game', search: '' }
      expect(mounted.signInUrl()).toBe('/_apps/game/_marcapony/sign-in?return=%2F')
      globals.location = { pathname: '/_apps/gamers/play', search: '' }
      expect(mounted.signInUrl()).toBe(
        '/_apps/game/_marcapony/sign-in?return=%2F_apps%2Fgamers%2Fplay',
      )
    } finally {
      globals.location = before
    }
  })
})

describe('detectAppBase', () => {
  const globals = globalThis as { location?: unknown }

  function at<T>(pathname: string | undefined, run: () => T): T {
    const before = globals.location
    try {
      globals.location = pathname === undefined ? undefined : { pathname, search: '' }
      return run()
    } finally {
      globals.location = before
    }
  }

  it('finds the site mount of the page', () => {
    expect(at('/_apps/x/', detectAppBase)).toBe('/_apps/x')
    expect(at('/_apps/x', detectAppBase)).toBe('/_apps/x')
    expect(at('/_apps/x-y/z', detectAppBase)).toBe('/_apps/x-y')
  })

  it('answers the root elsewhere', () => {
    expect(at('/', detectAppBase)).toBe('')
    expect(at('/_apps/', detectAppBase)).toBe('')
    expect(at('/_apps', detectAppBase)).toBe('')
    expect(at('/play/_apps/x', detectAppBase)).toBe('')
    expect(at(undefined, detectAppBase)).toBe('')
  })

  it('refuses what is not a slug', () => {
    expect(at('/_apps/X/', detectAppBase)).toBe('')
    expect(at('/_apps/x-/', detectAppBase)).toBe('')
    expect(at('/_apps/-x/', detectAppBase)).toBe('')
    expect(at('/_apps/x--y/', detectAppBase)).toBe('')
    expect(at('/_apps/x_y/', detectAppBase)).toBe('')
  })

  it('makes the default helpers call the mount', async () => {
    const calls: string[] = []
    const fetchImpl = (async (url: string | URL | Request) => {
      calls.push(String(url))
      return json({ signedIn: false })
    }) as typeof globalThis.fetch
    const detected = createBrowserAuth({ fetch: fetchImpl })
    await at('/_apps/the-game/level/2', () => detected.me())
    await at('/', () => detected.me())
    expect(calls).toEqual(['/_apps/the-game/_marcapony/auth/me', '/_marcapony/auth/me'])
    expect(at('/_apps/the-game/', () => auth.signInUrl({ returnTo: '/' }))).toBe(
      '/_apps/the-game/_marcapony/sign-in?return=%2F',
    )
  })

  it('lets an explicit base win', async () => {
    const calls: string[] = []
    const fetchImpl = (async (url: string | URL | Request) => {
      calls.push(String(url))
      return json({ signedIn: false })
    }) as typeof globalThis.fetch
    const root = createBrowserAuth({ base: '', fetch: fetchImpl })
    const other = createBrowserAuth({ base: '/_apps/other/', fetch: fetchImpl })
    await at('/_apps/the-game/', () => root.me())
    await at('/_apps/the-game/', () => other.me())
    expect(calls).toEqual(['/_marcapony/auth/me', '/_apps/other/_marcapony/auth/me'])
  })
})
