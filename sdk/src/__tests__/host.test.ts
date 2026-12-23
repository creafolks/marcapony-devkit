import { describe, expect, it } from 'bun:test'
import { connectHost, DASHBOARD_ORIGINS } from '../host'

const DASHBOARD = 'https://app.marcapony.com'
const APP = 'https://preview--env-1.marcapony.page'

interface Posted {
  message: Record<string, unknown>
  origin: string
}

function fakeElement() {
  const properties = new Map<string, string>()
  const classes = new Set<string>()
  return {
    properties,
    classes,
    style: {
      colorScheme: '',
      setProperty: (name: string, value: string) => properties.set(name, value),
      removeProperty: (name: string) => properties.delete(name),
    },
    classList: {
      toggle: (name: string, force: boolean) => {
        if (force) classes.add(name)
        else classes.delete(name)
        return force
      },
    },
  }
}

interface FakeOptions {
  framed?: boolean
  ancestor?: string | null
  referrer?: string
  confirmAnswer?: boolean
}

function fake(options: FakeOptions = {}) {
  const { framed = true, ancestor = DASHBOARD, referrer = '', confirmAnswer = true } = options
  const posted: Posted[] = []
  const listeners: Array<(event: unknown) => void> = []
  const confirms: string[] = []
  const opened: Array<{ url: string; target: string; features: string }> = []
  const documentListeners: Array<() => void> = []
  const location = {
    ancestorOrigins: ancestor ? [ancestor] : [],
    href: `${APP}/orders`,
    pathname: '/orders',
    search: '',
  }
  const history = {
    pushState(_state: unknown, _title: string, url?: string) {
      if (!url) return
      const next = new URL(url, location.href)
      location.href = next.href
      location.pathname = next.pathname
      location.search = next.search
    },
    replaceState(state: unknown, title: string, url?: string) {
      history.pushState(state, title, url)
    },
  }
  const parent = {
    postMessage: (message: Record<string, unknown>, origin: string) =>
      posted.push({ message, origin }),
  }
  const root = fakeElement()
  const win = {
    parent: undefined as unknown,
    addEventListener: (_type: string, listener: (event: unknown) => void) => {
      listeners.push(listener)
    },
    navigator: { language: 'tr-TR' },
    location,
    history,
    open: (url: string, target: string, features: string) => {
      opened.push({ url, target, features })
      return null
    },
    document: {
      referrer,
      documentElement: root,
      visibilityState: 'visible',
      addEventListener: (_type: string, listener: () => void) => {
        documentListeners.push(listener)
      },
    },
    confirm: (text: string) => {
      confirms.push(text)
      return confirmAnswer
    },
  }
  win.parent = framed ? parent : win
  const window = win as unknown as Window
  return {
    window,
    posted,
    root,
    confirms,
    opened,
    history,
    location,
    setDocumentVisibility(state: 'visible' | 'hidden') {
      ;(win.document as { visibilityState: string }).visibilityState = state
      for (const listener of documentListeners) listener()
    },
    deliver(data: unknown, origin = DASHBOARD, source: unknown = parent) {
      for (const listener of listeners) listener({ data, origin, source })
    },
  }
}

const theme = (overrides: Record<string, unknown> = {}) => ({
  appearance: 'dark',
  radius: '0.5rem',
  colors: {
    background: 'rgb(18 18 18)',
    foreground: 'rgb(237 237 237)',
    primary: 'rgb(147 51 234)',
    primaryText: 'rgb(192 150 255)',
    chart1: 'rgb(99 120 255)',
    ...overrides,
  },
})

const init = (extra: Record<string, unknown> = {}) => ({
  type: 'mp:init',
  surface: 'dashboard',
  bridgeVersion: 1,
  theme: theme(),
  locale: 'en',
  path: '/',
  ...extra,
})

describe('connectHost: standalone', () => {
  it('does nothing and falls back to the browser dialog', async () => {
    const env = fake({ framed: false, confirmAnswer: false })
    const host = connectHost({ window: env.window })
    expect(host.surface).toBe('standalone')
    expect(host.theme).toBe('light')
    expect(host.locale).toBe('tr')
    host.setTitle('Orders')
    host.navigate('/orders')
    host.toast('info', 'Saved')
    host.open({ kind: 'order', id: 'o1' })
    host.askMarco('Summarise today')
    host.reportIdentity(true)
    host.applyTheme()
    expect(env.posted).toEqual([])
    expect(env.root.properties.size).toBe(0)
    expect(env.root.classes.size).toBe(0)
    expect(await host.confirm({ title: 'Delete?', body: 'This cannot be undone.' })).toBe(false)
    expect(env.confirms).toEqual(['Delete?\n\nThis cannot be undone.'])
  })

  it('returns the same host for the same window', () => {
    const env = fake({ framed: false })
    expect(connectHost({ window: env.window })).toBe(connectHost({ window: env.window }))
  })
})

describe('connectHost: greeting', () => {
  it('says mp:ready to the origin of the framing page', () => {
    const env = fake()
    connectHost({ window: env.window })
    expect(env.posted).toEqual([{ message: { type: 'mp:ready', bridge: 2 }, origin: DASHBOARD }])
  })

  it('falls back to the referrer, then to the dashboard origins, never to *', () => {
    const viaReferrer = fake({ ancestor: null, referrer: `${DASHBOARD}/business/apps` })
    connectHost({ window: viaReferrer.window })
    expect(viaReferrer.posted.map((p) => p.origin)).toEqual([DASHBOARD])

    const unknown = fake({ ancestor: null })
    connectHost({ window: unknown.window })
    expect(unknown.posted.map((p) => p.origin)).toEqual([...DASHBOARD_ORIGINS])
    expect(unknown.posted.some((p) => p.origin === '*')).toBe(false)
  })

  it("ignores a referrer that is the app's own page after a load inside the frame", () => {
    const reloaded = fake({ ancestor: null, referrer: `${APP}/customers` })
    connectHost({ window: reloaded.window })
    expect(reloaded.posted.map((p) => p.origin)).toEqual([...DASHBOARD_ORIGINS])
  })
})

describe('connectHost: dashboard', () => {
  it('takes surface, theme and locale from mp:init and paints the theme', () => {
    const env = fake()
    const host = connectHost({ window: env.window })
    const changes: string[] = []
    host.onChange((h) => changes.push(`${h.surface}/${h.theme}/${h.locale}`))
    host.applyTheme()
    expect(env.root.properties.size).toBe(0)

    env.deliver(init())
    expect(host.surface).toBe('dashboard')
    expect(host.theme).toBe('dark')
    expect(host.locale).toBe('en')
    expect(changes).toEqual(['dashboard/dark/en'])
    expect(env.root.properties.get('--background')).toBe('18 18 18')
    expect(env.root.properties.get('--primary-text')).toBe('192 150 255')
    expect(env.root.properties.get('--chart-1')).toBe('99 120 255')
    expect(env.root.properties.get('--radius')).toBe('0.5rem')
    expect(env.root.classes.has('dark')).toBe(true)
    expect(env.root.style.colorScheme).toBe('dark')
  })

  it('follows later themes, dropping a value the new theme leaves out', () => {
    const env = fake()
    const host = connectHost({ window: env.window })
    host.applyTheme()
    env.deliver(init())
    env.deliver({
      type: 'mp:theme',
      theme: {
        appearance: 'light',
        colors: { background: 'rgb(255 255 255)', primary: 'rgb(126 34 206)' },
      },
    })
    expect(host.theme).toBe('light')
    expect(env.root.properties.get('--background')).toBe('255 255 255')
    expect(env.root.properties.has('--primary-text')).toBe(false)
    expect(env.root.classes.has('dark')).toBe(false)
  })

  it('writes nothing for a value that is not an rgb triplet', () => {
    const env = fake()
    const host = connectHost({ window: env.window })
    host.applyTheme()
    env.deliver(
      init({
        theme: theme({ background: 'url(javascript:1)', foreground: 'rgb(999 0 0)' }),
      }),
    )
    expect(env.root.properties.has('--background')).toBe(false)
    expect(env.root.properties.has('--foreground')).toBe(false)
  })

  it('follows mp:locale', () => {
    const env = fake()
    const host = connectHost({ window: env.window })
    env.deliver(init())
    env.deliver({ type: 'mp:locale', locale: 'tr' })
    expect(host.locale).toBe('tr')
    env.deliver({ type: 'mp:locale', locale: 'de' })
    expect(host.locale).toBe('tr')
  })

  it('refuses a dashboard claim from another origin or another window', () => {
    const env = fake()
    const host = connectHost({ window: env.window })
    env.deliver(init(), 'https://evil.example')
    expect(host.surface).toBe('standalone')
    env.deliver(init(), DASHBOARD, { postMessage: () => {} })
    expect(host.surface).toBe('standalone')
    env.deliver(init(), 'http://localhost:3000')
    expect(host.surface).toBe('dashboard')
  })

  it('ignores a later message from an origin other than the one it pinned', () => {
    const env = fake()
    const host = connectHost({ window: env.window })
    env.deliver(init())
    env.deliver({ type: 'mp:locale', locale: 'tr' }, 'https://staging-app.marcapony.com')
    expect(host.locale).toBe('en')
  })

  it('sends what it was asked before the host answered, once, to the pinned origin', () => {
    const env = fake()
    const host = connectHost({ window: env.window })
    host.setTitle('Orders')
    expect(env.posted.length).toBe(1)
    env.deliver(init())
    expect(env.posted.slice(1)).toEqual([
      { message: { type: 'mp:title', title: 'Orders' }, origin: DASHBOARD },
    ])
    host.navigate('/orders')
    host.toast('success', 'Saved')
    host.open({ kind: 'customer', id: 'c1' })
    host.askMarco('  Draft a reply  ')
    host.reportIdentity(false)
    expect(env.posted.slice(2).map((p) => p.message)).toEqual([
      { type: 'mp:navigate', path: '/orders' },
      { type: 'mp:toast', level: 'success', message: 'Saved' },
      { type: 'mp:open', target: { kind: 'customer', id: 'c1' } },
      { type: 'mp:marco', prompt: 'Draft a reply' },
      { type: 'mp:identity', signedIn: false },
    ])
    expect(env.posted.every((p) => p.origin === DASHBOARD)).toBe(true)
  })

  it('checks what it sends', () => {
    const env = fake()
    const host = connectHost({ window: env.window })
    env.deliver(init())
    const before = env.posted.length
    host.navigate('//elsewhere.example')
    host.navigate('https://elsewhere.example')
    host.navigate('/a\\b')
    host.open({ kind: 'invoice' as 'order', id: 'x' })
    host.open({ kind: 'order', id: '' })
    host.askMarco('   ')
    expect(env.posted.length).toBe(before)
    host.setTitle('x'.repeat(200))
    expect((env.posted.at(-1)?.message.title as string | undefined)?.length).toBe(120)
  })

  it('lets at most five toasts through in ten seconds', () => {
    const env = fake()
    const host = connectHost({ window: env.window })
    env.deliver(init())
    const before = env.posted.length
    for (let i = 0; i < 8; i++) host.toast('info', `n${i}`)
    expect(env.posted.length - before).toBe(5)
  })

  it('asks the host to confirm and resolves with its answer', async () => {
    const env = fake()
    const host = connectHost({ window: env.window })
    env.deliver(init())
    const answer = host.confirm({
      title: 'Delete order?',
      body: 'It cannot be undone.',
      confirmLabel: 'Delete',
      destructive: true,
    })
    const request = env.posted.at(-1)?.message as Record<string, unknown>
    expect(request).toMatchObject({
      type: 'mp:confirm',
      title: 'Delete order?',
      body: 'It cannot be undone.',
      confirmLabel: 'Delete',
      destructive: true,
    })
    env.deliver({ type: 'mp:confirm:result', id: 'other', ok: true })
    env.deliver({ type: 'mp:confirm:result', id: request.id, ok: true }, 'https://evil.example')
    env.deliver({ type: 'mp:confirm:result', id: request.id, ok: true })
    expect(await answer).toBe(true)
    expect(env.confirms).toEqual([])

    const declined = host.confirm({ title: 'Sure?', body: '' })
    const second = env.posted.at(-1)?.message as Record<string, unknown>
    env.deliver({ type: 'mp:confirm:result', id: second.id, ok: false })
    expect(await declined).toBe(false)
  })
})

describe('connectHost: confirm before the host speaks', () => {
  it('waits for mp:init, then asks the dashboard', async () => {
    const env = fake()
    const host = connectHost({ window: env.window })
    const answer = host.confirm({ title: 'Delete?', body: 'Gone for good.' })
    expect(env.posted.map((p) => p.message.type)).toEqual(['mp:ready'])
    env.deliver(init())
    const request = env.posted.find((p) => p.message.type === 'mp:confirm')?.message as Record<
      string,
      unknown
    >
    expect(request).toMatchObject({ title: 'Delete?', body: 'Gone for good.' })
    env.deliver({ type: 'mp:confirm:result', id: request.id, ok: true })
    expect(await answer).toBe(true)
    expect(env.confirms).toEqual([])
  })
})

describe('connectHost: portal', () => {
  it('reads a theme alone as a portal and sends only what a portal understands', async () => {
    const env = fake({ ancestor: 'https://portal.example' })
    const host = connectHost({ window: env.window })
    host.applyTheme()
    host.setTitle('Orders')
    env.deliver({ type: 'mp:theme', theme: theme() }, 'https://portal.example')
    expect(host.surface).toBe('portal')
    expect(host.theme).toBe('dark')
    expect(env.root.properties.get('--background')).toBe('18 18 18')
    host.toast('info', 'Hello')
    host.askMarco('Hi')
    // The bare theme pins the portal; the SDK greets it there once more in
    // case it speaks version 2, and sends the title at once.
    expect(env.posted.map((p) => p.message.type)).toEqual(['mp:ready', 'mp:ready', 'mp:title'])
    expect(env.posted.at(-1)?.origin).toBe('https://portal.example')
    // A framed page cannot open the browser's dialog: the app draws its own.
    expect(await host.confirm({ title: 'Sure?', body: 'Really.' })).toBe(false)
    expect(env.confirms).toEqual([])
  })
})

const PORTAL = 'https://portal.example'

const initV2 = (extra: Record<string, unknown> = {}) => ({
  type: 'mp:init',
  surface: 'portal',
  bridgeVersion: 2,
  theme: theme(),
  locale: 'tr',
  path: '/orders',
  visible: true,
  capabilities: ['toast', 'confirm', 'open', 'open-tab', 'notifications', 'go', 'viewport'],
  ...extra,
})

function lastOf(env: ReturnType<typeof fake>, type: string) {
  return [...env.posted].reverse().find((p) => p.message.type === type)
}

describe('connectHost: bridge v2', () => {
  it('reads surface, capabilities and visibility from mp:init', () => {
    const env = fake({ ancestor: PORTAL })
    const host = connectHost({ window: env.window })
    expect(host.bridgeVersion).toBe(0)
    expect(host.capabilities()).toEqual([])
    env.deliver(
      initV2({ capabilities: ['toast', 'open-tab', 'resize', 'go'], visible: false }),
      PORTAL,
    )
    expect(host.surface).toBe('portal')
    expect(host.bridgeVersion).toBe(2)
    expect(host.capabilities()).toEqual(['toast', 'open-tab', 'go'])
    expect(host.visible).toBe(false)
  })

  it('takes the panel as the dashboard, only from its origins', () => {
    const env = fake()
    const host = connectHost({ window: env.window })
    env.deliver(initV2({ surface: 'panel' }), 'https://evil.example')
    expect(host.surface).toBe('standalone')
    env.deliver(initV2({ surface: 'panel' }))
    expect(host.surface).toBe('dashboard')
  })

  it('lets toast, confirm and open reach a portal that lists them', async () => {
    const env = fake({ ancestor: PORTAL })
    const host = connectHost({ window: env.window })
    env.deliver(initV2(), PORTAL)
    host.toast('success', 'Saved')
    host.open({ kind: 'order', id: 'o1' })
    host.askMarco('Hi')
    host.reportIdentity(false)
    const answer = host.confirm({ title: 'Delete?', body: 'Gone.' })
    const request = lastOf(env, 'mp:confirm')?.message as Record<string, unknown>
    env.deliver({ type: 'mp:confirm:result', id: request.id, ok: true }, PORTAL)
    expect(await answer).toBe(true)
    const types = env.posted.map((p) => p.message.type)
    expect(types).toContain('mp:toast')
    expect(types).toContain('mp:open')
    expect(types).not.toContain('mp:marco')
    expect(types).not.toContain('mp:identity')
    expect(env.posted.every((p) => p.origin === PORTAL)).toBe(true)
  })

  it('sends nothing a host does not list', async () => {
    const env = fake({ ancestor: PORTAL })
    const host = connectHost({ window: env.window })
    env.deliver(initV2({ capabilities: [] }), PORTAL)
    host.toast('info', 'x')
    host.open({ kind: 'order', id: 'o1' })
    expect(await host.confirm({ title: 'Sure?', body: '' })).toBe(false)
    expect(await host.openInNewTab('/scan')).toBe('unsupported')
    expect(await host.requestNotifications({ category: 'reward' })).toBe('unsupported')
    expect(env.posted.map((p) => p.message.type)).toEqual(['mp:ready'])
  })

  it('upgrades a portal that sends its theme before mp:init', () => {
    const env = fake({ ancestor: PORTAL })
    const host = connectHost({ window: env.window })
    host.toast('info', 'early')
    env.deliver({ type: 'mp:theme', theme: theme() }, PORTAL)
    expect(lastOf(env, 'mp:ready')?.origin).toBe(PORTAL)
    expect(lastOf(env, 'mp:toast')).toBeUndefined()
    env.deliver(initV2(), PORTAL)
    expect(host.bridgeVersion).toBe(2)
    expect(lastOf(env, 'mp:toast')?.message).toEqual({
      type: 'mp:toast',
      level: 'info',
      message: 'early',
    })
  })

  it('reports the location as mp:location to v2 and as mp:navigate to v1', () => {
    const v2 = fake({ ancestor: PORTAL })
    connectHost({ window: v2.window }).reportLocation('/orders?tab=open')
    v2.deliver(initV2(), PORTAL)
    expect(lastOf(v2, 'mp:location')?.message).toEqual({
      type: 'mp:location',
      path: '/orders?tab=open',
    })

    const v1 = fake()
    connectHost({ window: v1.window }).reportLocation('/orders')
    v1.deliver(init())
    expect(lastOf(v1, 'mp:navigate')?.message).toEqual({ type: 'mp:navigate', path: '/orders' })
    expect(lastOf(v1, 'mp:location')).toBeUndefined()
  })

  it('refuses a path that fails the rule loudly', async () => {
    const env = fake({ ancestor: PORTAL })
    const host = connectHost({ window: env.window })
    env.deliver(initV2(), PORTAL)
    for (const bad of [
      'orders',
      '/a/../admin',
      '/a/%2e%2e/admin',
      '/a//b',
      '/a\\b',
      `/${'x'.repeat(1000)}`,
    ]) {
      expect(() => host.reportLocation(bad)).toThrow(TypeError)
      await expect(host.openInNewTab(bad)).rejects.toThrow(TypeError)
    }
    expect(env.posted.some((p) => p.message.type === 'mp:open-tab')).toBe(false)
    expect(env.posted.some((p) => p.message.type === 'mp:location')).toBe(false)
  })

  it('follows history changes with trackLocation, without the fragment', () => {
    const env = fake({ ancestor: PORTAL })
    const host = connectHost({ window: env.window })
    env.deliver(initV2(), PORTAL)
    const stop = host.trackLocation()
    expect(lastOf(env, 'mp:location')?.message.path).toBe('/orders')
    env.window.history.pushState(null, '', '/orders/o1?x=1#secret')
    expect(lastOf(env, 'mp:location')?.message.path).toBe('/orders/o1?x=1')
    env.window.history.replaceState(null, '', '/orders/o1?x=1')
    const count = env.posted.filter((p) => p.message.type === 'mp:location').length
    expect(count).toBe(2)
    stop()
    env.window.history.pushState(null, '', '/customers')
    expect(env.posted.filter((p) => p.message.type === 'mp:location').length).toBe(2)
  })

  it('hands mp:go to onGo and ignores an unsafe path', () => {
    const env = fake({ ancestor: PORTAL })
    const host = connectHost({ window: env.window })
    const paths: string[] = []
    host.onGo((path) => paths.push(path))
    env.deliver({ type: 'mp:go', path: '/customers' }, PORTAL)
    env.deliver(initV2(), PORTAL)
    env.deliver({ type: 'mp:go', path: '/customers' }, PORTAL)
    env.deliver({ type: 'mp:go', path: '//evil.example' }, PORTAL)
    env.deliver({ type: 'mp:go', path: '/x' }, 'https://evil.example')
    expect(paths).toEqual(['/customers'])
  })

  it('merges mp:visibility with the tab visibility', () => {
    const env = fake({ ancestor: PORTAL })
    const host = connectHost({ window: env.window })
    const seen: boolean[] = []
    host.onVisibility((visible) => seen.push(visible))
    env.deliver({ type: 'mp:theme', theme: theme() }, PORTAL)
    env.deliver({ type: 'mp:visibility', visible: false }, PORTAL)
    expect(host.visible).toBe(false)
    env.deliver({ type: 'mp:visibility', visible: true }, PORTAL)
    env.setDocumentVisibility('hidden')
    expect(host.visible).toBe(false)
    env.setDocumentVisibility('visible')
    env.deliver({ type: 'mp:visibility', visible: 'no' }, PORTAL)
    expect(seen).toEqual([false, true, false, true])
  })

  it('opens a new tab through the host and returns its answer', async () => {
    const env = fake({ ancestor: PORTAL })
    const host = connectHost({ window: env.window })
    env.deliver(initV2(), PORTAL)
    const result = host.openInNewTab()
    const request = lastOf(env, 'mp:open-tab')?.message as Record<string, unknown>
    expect(request.path).toBe('/orders')
    expect(typeof request.id).toBe('string')
    env.deliver(
      { type: 'mp:open-tab:result', id: request.id, result: 'opened' },
      'https://evil.example',
    )
    env.deliver({ type: 'mp:open-tab:result', id: request.id, result: 'blocked' }, PORTAL)
    expect(await result).toBe('blocked')
    expect(env.opened).toEqual([])
  })

  it('answers unsupported for a new tab without a frame', async () => {
    const env = fake({ framed: false })
    const host = connectHost({ window: env.window })
    expect(await host.openInNewTab('/scan')).toBe('unsupported')
  })

  it('asks the host for notifications and returns its answer', async () => {
    const env = fake({ ancestor: PORTAL })
    const host = connectHost({ window: env.window })
    env.deliver(initV2(), PORTAL)
    const result = host.requestNotifications({ category: 'reward' })
    const request = lastOf(env, 'mp:notifications')?.message as Record<string, unknown>
    expect(request).toMatchObject({ type: 'mp:notifications', category: 'reward' })
    env.deliver(
      { type: 'mp:notifications:result', id: request.id, result: 'needs_install' },
      PORTAL,
    )
    expect(await result).toBe('needs_install')
    await expect(host.requestNotifications({ category: 'Reward!' })).rejects.toThrow(TypeError)
  })

  it('opens the opt-in page in a tab where the host cannot ask', async () => {
    const env = fake({ framed: false })
    const host = connectHost({ window: env.window })
    const optInUrl = 'https://site.example/account/tr/notifications/enable?app=a1&category=reward'
    expect(await host.requestNotifications({ category: 'reward', optInUrl })).toBe('unsupported')
    expect(env.opened).toEqual([{ url: optInUrl, target: '_blank', features: 'noopener' }])
    await expect(
      host.requestNotifications({ category: 'reward', optInUrl: 'http://site.example/x' }),
    ).rejects.toThrow(TypeError)
  })

  it('opens an external https page itself with noopener, and refuses anything else', () => {
    const env = fake({ ancestor: PORTAL })
    const host = connectHost({ window: env.window })
    host.openExternal('https://pay.example/l/abc')
    expect(env.opened).toEqual([
      { url: 'https://pay.example/l/abc', target: '_blank', features: 'noopener' },
    ])
    expect(() => host.openExternal('http://pay.example/l/abc')).toThrow(TypeError)
    expect(() => host.openExternal('javascript:alert(1)')).toThrow(TypeError)
    expect(() => host.openExternal('/pay/abc')).toThrow(TypeError)
    expect(env.posted.map((p) => p.message.type)).toEqual(['mp:ready'])
  })

  it('passes mp:viewport to onViewport', () => {
    const env = fake({ ancestor: PORTAL })
    const host = connectHost({ window: env.window })
    const seen: unknown[] = []
    host.onViewport((viewport) => seen.push(viewport))
    env.deliver(initV2(), PORTAL)
    env.deliver({ type: 'mp:viewport', height: 640, keyboard: true }, PORTAL)
    env.deliver({ type: 'mp:viewport', height: -1, keyboard: false }, PORTAL)
    expect(seen).toEqual([{ height: 640, keyboard: true }])
    expect(host.viewport).toEqual({ height: 640, keyboard: true })
  })

  it('reads the extra theme keys a portal sends', () => {
    const env = fake({ ancestor: PORTAL })
    const host = connectHost({ window: env.window })
    host.applyTheme()
    env.deliver(
      initV2({ theme: theme({ secondary: 'rgb(1 2 3)', cardForeground: 'rgb(4 5 6)' }) }),
      PORTAL,
    )
    expect(env.root.properties.get('--secondary')).toBe('1 2 3')
    expect(env.root.properties.get('--card-foreground')).toBe('4 5 6')
  })
})
