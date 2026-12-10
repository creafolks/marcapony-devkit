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
    location: { ancestorOrigins: ancestor ? [ancestor] : [], href: `${APP}/orders` },
    document: { referrer, documentElement: root },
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
    expect(env.posted).toEqual([{ message: { type: 'mp:ready' }, origin: DASHBOARD }])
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
    expect(env.posted.map((p) => p.message.type)).toEqual(['mp:ready', 'mp:title'])
    expect(env.posted.at(-1)?.origin).toBe('https://portal.example')
    // A framed page cannot open the browser's dialog: the app draws its own.
    expect(await host.confirm({ title: 'Sure?', body: 'Really.' })).toBe(false)
    expect(env.confirms).toEqual([])
  })
})
