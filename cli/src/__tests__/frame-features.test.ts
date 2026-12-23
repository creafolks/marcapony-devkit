import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { renderAgents } from '../agents'
import { CliError } from '../api'
import {
  APPROVAL_BROWSER_FEATURES,
  AUTO_BROWSER_FEATURES,
  browserFeaturesProblems,
} from '../browser-features'
import { runDeployDetailed } from '../deploy'
import { notificationsProblems } from '../notifications'
import { deployRequestsLines } from '../requests'

describe('browserFeaturesProblems', () => {
  it('accepts names and objects with a reason, and an absent field', () => {
    expect(browserFeaturesProblems({ manifest: 2 })).toEqual([])
    expect(
      browserFeaturesProblems({
        manifest: 2,
        browserFeatures: [
          'fullscreen',
          { feature: 'camera', reason: { tr: 'QR kodu okumak için', en: 'To scan QR codes' } },
          { feature: 'geolocation' },
        ],
      }),
    ).toEqual([])
  })

  it('refuses notifications and hardware with the reason', () => {
    const problems = browserFeaturesProblems({
      manifest: 2,
      browserFeatures: ['notifications', 'usb', 'bluetooth'],
    })
    expect(problems).toHaveLength(3)
    expect(problems[0]).toContain('host.requestNotifications()')
    expect(problems[1]).toContain('"usb" is not offered to apps')
    expect(problems[2]).toContain('"bluetooth" is not offered to apps')
  })

  it('refuses an unknown name, a duplicate, a bad entry and too many', () => {
    const problemsOf = (browserFeatures: unknown) =>
      browserFeaturesProblems({ manifest: 2, browserFeatures })
    expect(problemsOf(['webcam'])[0]).toContain('"webcam" is not a browser feature')
    expect(problemsOf(['camera', { feature: 'camera' }])).toEqual([
      '"camera" is listed twice in browserFeatures',
    ])
    expect(problemsOf([42])[0]).toContain('browserFeatures[0] is a feature name')
    expect(problemsOf([{ feature: 'camera', reason: 'scan', why: 1 }])).toEqual([
      'browserFeatures[0] has an unknown field "why"',
      'the reason of "camera" is { "tr": "...", "en": "..." }',
    ])
    // As the platform: at most 200 characters per language, and a blank one is
    // accepted (the platform drops it).
    expect(problemsOf([{ feature: 'camera', reason: { tr: 'x'.repeat(201) } }])).toEqual([
      'the reason of "camera" in "tr" has at most 200 characters',
    ])
    expect(problemsOf([{ feature: 'camera', reason: { tr: '  ', en: 'To scan' } }])).toEqual([])
    const thirteen = [...AUTO_BROWSER_FEATURES, ...APPROVAL_BROWSER_FEATURES, 'fullscreen']
    expect(problemsOf(thirteen)).toContain('browserFeatures has at most 12 entries')
    expect(problemsOf('camera')).toHaveLength(1)
  })

  it('needs the second format', () => {
    expect(browserFeaturesProblems({ browserFeatures: ['camera'] })).toEqual([
      'browserFeatures needs "manifest": 2',
    ])
  })
})

const REWARD = {
  id: 'reward',
  label: { tr: 'Ödül hazır', en: 'Reward ready' },
  kind: 'transactional',
  emailFallback: true,
}

const notifying = (extra: Record<string, unknown> = {}) => ({
  manifest: 2,
  placement: 'portal',
  dataAccess: 'customer',
  apiScopes: ['customers:read', { scope: 'notifications:send', reason: 'Ödül bildirimi' }],
  notifications: { categories: [REWARD] },
  ...extra,
})

describe('notificationsProblems', () => {
  it('accepts declared categories with customer data and the scope', () => {
    expect(notificationsProblems(notifying())).toEqual([])
    expect(notificationsProblems(notifying({ apiScopes: ['notifications:send'] }))).toEqual([])
    expect(notificationsProblems({ manifest: 2 })).toEqual([])
  })

  it('needs customer data access and the notifications:send scope', () => {
    expect(notificationsProblems(notifying({ dataAccess: 'account' }))).toEqual([
      'notifications go to the app\'s customers, so the app needs "dataAccess": "customer" (it is "account")',
    ])
    const teamApp = notifying({ placement: 'dashboard', dataAccess: 'team' })
    expect(notificationsProblems(teamApp)).toEqual([
      'notifications go to customers: a dashboard app works with team data',
    ])
    expect(notificationsProblems(notifying({ apiScopes: ['customers:read'] }))[0]).toContain(
      '"notifications:send" scope in apiScopes',
    )
    expect(notificationsProblems(notifying({ apiScopes: undefined }))).toHaveLength(1)
  })

  it('refuses the scope alone on an app without customer data access, as the platform does', () => {
    const scopeOnly = { manifest: 2, apiScopes: ['notifications:send'] }
    expect(notificationsProblems({ ...scopeOnly, dataAccess: 'customer' })).toEqual([])
    expect(notificationsProblems(scopeOnly)).toEqual([])
    expect(notificationsProblems({ ...scopeOnly, dataAccess: 'account' })[0]).toContain(
      'the "notifications:send" scope:',
    )
    expect(notificationsProblems({ ...scopeOnly, placement: 'dashboard' })).toHaveLength(1)
  })

  it('caps a label at 60 characters, as the platform does', () => {
    const long = { ...REWARD, label: { tr: 'x'.repeat(61), en: 'y'.repeat(61) } }
    expect(notificationsProblems(notifying({ notifications: { categories: [long] } }))).toEqual([
      'notifications.categories[0].label.tr has at most 60 characters',
      'notifications.categories[0].label.en has at most 60 characters',
    ])
  })

  it('refuses marketing, bad ids, duplicates and missing labels', () => {
    const problems = notificationsProblems(
      notifying({
        notifications: {
          categories: [
            { ...REWARD, kind: 'marketing' },
            { ...REWARD, id: 'Reward' },
            REWARD,
            REWARD,
            { id: 'booking', kind: 'transactional', label: { en: 'Booking' } },
            { ...REWARD, id: 'order', emailFallback: 'yes', color: 'red' },
          ],
        },
      }),
    )
    expect(problems).toEqual([
      'notifications.categories[0]: marketing notifications are not offered; a category is "kind": "transactional", about something the customer did or has with the business',
      'notifications.categories[1].id is 2 to 32 of a-z, 0-9 and _, starting with a letter',
      'the notification category "reward" is declared twice',
      'the notification category "reward" is declared twice',
      'notifications.categories[4].label needs "tr", the name the customer sees (and "en")',
      'notifications.categories[5] has an unknown field "color"',
      'notifications.categories[5].emailFallback is true or false',
    ])
  })

  it('refuses an empty list, too many categories and the first format', () => {
    expect(notificationsProblems(notifying({ notifications: { categories: [] } }))).toEqual([
      'notifications.categories lists 1 to 10 categories',
    ])
    const many = Array.from({ length: 11 }, (_, i) => ({ ...REWARD, id: `c${i + 10}` }))
    expect(notificationsProblems(notifying({ notifications: { categories: many } }))).toEqual([
      'notifications.categories has at most 10 categories',
    ])
    expect(notificationsProblems({ notifications: { categories: [REWARD] } })).toEqual([
      'notifications needs "manifest": 2',
    ])
  })
})

describe('the published schema', () => {
  const schema = JSON.parse(
    readFileSync(new URL('../../manifest.schema.json', import.meta.url), 'utf8'),
  ) as {
    properties: Record<string, Record<string, unknown> | undefined>
    $defs: Record<string, { enum?: string[] } | undefined>
  }

  it('lists the browser features and the notifications block', () => {
    expect(schema.properties.browserFeatures?.maxItems).toBe(12)
    expect(schema.$defs.browserFeature?.enum).toEqual([
      ...AUTO_BROWSER_FEATURES,
      ...APPROVAL_BROWSER_FEATURES,
    ])
    expect(schema.properties.notifications?.required).toEqual(['categories'])
  })
})

describe('the deploy output', () => {
  it('names a browser feature waiting for the owner', () => {
    const lines = deployRequestsLines({
      granted: ['fullscreen'],
      pending: [
        { kind: 'browser_feature', value: 'camera', reason: { tr: 'QR', en: 'To scan QR codes' } },
      ],
      removed: [],
    })
    expect(lines).toContain('    - browser feature camera ("To scan QR codes")')
  })
})

describe('deploying browser features and notifications', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mp-frame-features-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function write(file: string, content: string): void {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), content)
  }

  function project(config: Record<string, unknown>): void {
    write('marcapony.json', JSON.stringify({ app: 'stamps', build: 'echo build', ...config }))
    write('.env.local', 'MARCAPONY_API_KEY=mpk_x\n')
    write('dist/server/index.js', 'export default {}')
  }

  function recorder() {
    const posts: Array<{ url: string; body: Record<string, unknown> }> = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      const u = String(url)
      if (init?.method === 'POST') posts.push({ url: u, body: JSON.parse(String(init.body)) })
      if (u.endsWith('/source-head')) {
        return new Response('{"error":{"code":"not_found","message":"x"}}', { status: 404 })
      }
      if (u.endsWith('/validate')) return new Response('{"data":{"ok":true}}', { status: 200 })
      return new Response(
        JSON.stringify({ data: { id: 'd', status: 'live', hostname: null, error: null } }),
        { status: 201 },
      )
    }) as typeof fetch
    return { posts, fetchImpl }
  }

  const run = (fetchImpl: typeof fetch, onBuild: () => void = () => {}) =>
    runDeployDetailed({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: onBuild,
      log: () => {},
    })

  it('sends both fields inside the manifest', async () => {
    const features = [{ feature: 'camera', reason: { tr: 'QR kodu okumak için' } }]
    project(notifying({ browserFeatures: features }))
    const { posts, fetchImpl } = recorder()
    await run(fetchImpl)
    expect(posts).toHaveLength(2)
    for (const post of posts) {
      const manifest = post.body.manifest as Record<string, unknown>
      expect(manifest.browserFeatures).toEqual(features)
      expect(manifest.notifications).toEqual({ categories: [REWARD] })
    }
  })

  it('stops before the build and any request on a refused feature or a bad category', async () => {
    for (const config of [
      notifying({ browserFeatures: ['notifications'] }),
      notifying({ notifications: { categories: [{ ...REWARD, kind: 'marketing' }] } }),
    ]) {
      project(config)
      const { posts, fetchImpl } = recorder()
      let built = false
      const failure = await run(fetchImpl, () => {
        built = true
      }).catch((err: unknown) => err)
      expect(failure).toBeInstanceOf(CliError)
      expect(built).toBe(false)
      expect(posts).toHaveLength(0)
    }
  })
})

describe('AGENTS.md block', () => {
  it('points portal apps at connectHost, browser features and notifications', () => {
    const md = renderAgents({ appName: 'stamps', capabilities: [] })
    expect(md).toContain('host.trackLocation()')
    expect(md).toContain('browserFeatures')
    expect(md).toContain('host.requestNotifications({ category })')
    expect(md).toContain('mp.notifications.send(')
    expect(md).not.toContain('portal-theme.ts')
  })
})
