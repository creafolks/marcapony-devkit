import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CliError } from '../api'
import { runDeployDetailed } from '../deploy'
import { signInProblems, signInWarnings } from '../sign-in'

describe('signInProblems', () => {
  it('accepts a file without the fields', () => {
    expect(signInProblems({})).toEqual([])
    expect(signInProblems({ manifest: 2, placement: 'public' })).toEqual([])
  })

  it('accepts portal accounts and a full screen on a public app', () => {
    expect(
      signInProblems({
        manifest: 2,
        placement: 'public',
        accounts: 'portal',
        dataAccess: 'customer',
        signInScreen: {
          title: { en: 'Welcome back', tr: 'Tekrar hoş geldin' },
          text: 'Sign in to keep your score.',
          logo: '/logo.svg',
          layout: 'split-left',
          background: { type: 'image', image: '/sign-in.jpg', overlay: 40 },
        },
      }),
    ).toEqual([])
  })

  it('leaves an omitted placement to the platform', () => {
    expect(signInProblems({ manifest: 2, signIn: 'optional' })).toEqual([])
  })

  it('accepts a screen on a portal app, which always uses portal accounts', () => {
    expect(signInProblems({ manifest: 2, placement: 'portal', signInScreen: {} })).toEqual([])
    expect(
      signInProblems({ manifest: 2, placement: 'portal', accounts: 'portal', dataAccess: 'team' }),
    ).toEqual([])
  })

  it('refuses the fields on a public app without portal accounts', () => {
    const needs =
      'needs "accounts": "customers", so visitors can sign in with the portal\'s accounts'
    expect(signInProblems({ manifest: 2, placement: 'public', signIn: 'optional' })).toEqual([
      `signIn ${needs}`,
    ])
    expect(signInProblems({ manifest: 2, placement: 'public', signInScreen: {} })).toEqual([
      `signInScreen ${needs}`,
    ])
    expect(
      signInProblems({ manifest: 2, placement: 'public', accounts: 'none', signInScreen: {} }),
    ).toEqual([`signInScreen ${needs}`])
    expect(signInProblems({ manifest: 2, accounts: 'none', signInScreen: {} })).toEqual([
      `signInScreen ${needs}`,
    ])
  })

  it('refuses required sign-in on a public app', () => {
    expect(
      signInProblems({ manifest: 2, placement: 'public', accounts: 'portal', signIn: 'required' }),
    ).toEqual([
      'signIn "required" does not apply to a public app: anyone can open it. For an app only signed-in customers reach, use "placement": "portal"',
    ])
  })

  it('still accepts signIn during the compatibility window', () => {
    expect(
      signInProblems({ manifest: 2, placement: 'public', accounts: 'portal', signIn: 'optional' }),
    ).toEqual([])
    expect(signInProblems({ manifest: 2, placement: 'portal', signIn: 'optional' })).toEqual([])
    expect(signInProblems({ manifest: 2, placement: 'portal', signIn: 'required' })).toEqual([])
  })

  it('refuses a public app with portal accounts and another data access', () => {
    expect(
      signInProblems({
        manifest: 2,
        placement: 'public',
        accounts: 'portal',
        dataAccess: 'visitor',
      }),
    ).toEqual([
      'a public app with "accounts": "customers" works with the signed-in customer\'s data: "dataAccess" is "customer" (it is "visitor")',
    ])
    expect(signInProblems({ manifest: 2, accounts: 'portal', dataAccess: 'account' })).toEqual([
      'an app with "accounts": "customers" has "dataAccess": "customer" (or "team" in the portal), not "account"',
    ])
    expect(signInProblems({ manifest: 2, accounts: 'portal', dataAccess: 'team' })).toEqual([])
  })

  it('refuses a portal app without portal accounts', () => {
    expect(signInProblems({ manifest: 2, placement: 'portal', accounts: 'none' })).toEqual([
      'a portal app always uses the portal\'s accounts: "accounts" is "customers" or left out. For an app without sign-in use "placement": "public"',
    ])
  })

  it('refuses accounts on a dashboard app and an unknown value', () => {
    expect(signInProblems({ manifest: 2, placement: 'dashboard', accounts: 'portal' })).toEqual([
      'accounts does not apply to "placement": "dashboard": the team signs in to the dashboard',
    ])
    expect(signInProblems({ manifest: 2, placement: 'public', accounts: 'everyone' })).toEqual([
      'accounts is "customers" or "none"',
    ])
  })

  it('refuses the fields in the first format, which cannot carry them', () => {
    expect(
      signInProblems({
        placement: 'portal',
        accounts: 'portal',
        signIn: 'optional',
        signInScreen: {},
      }),
    ).toEqual([
      'accounts needs "manifest": 2',
      'signIn needs "manifest": 2',
      'signInScreen needs "manifest": 2',
    ])
  })

  it('refuses an unknown mode', () => {
    expect(signInProblems({ manifest: 2, placement: 'portal', signIn: 'never' })).toEqual([
      'signIn is "required" or "optional"',
    ])
  })

  it('reports every problem of the screen at once', () => {
    const problems = signInProblems({
      manifest: 2,
      placement: 'portal',
      signInScreen: {
        title: 'x'.repeat(61),
        text: { english: 'Hello', en: 'y'.repeat(301) },
        logo: 'https://cdn.test/logo.svg',
        layout: 'wide',
        colour: 'red',
        background: {
          type: 'image',
          from: '#ffffff',
          overlay: 0.4,
          angle: -1,
          imageUrl: 'https://cdn.test/a.jpg',
        },
      },
    })
    expect(problems).toEqual([
      'signInScreen.colour is not a known field',
      'signInScreen.title is 1 to 60 characters',
      'signInScreen.text: "english" is not a language code such as "en"',
      'signInScreen.text.en is 1 to 300 characters',
      'signInScreen.logo is a path in the public files that starts with "/"',
      'signInScreen.layout is one of: centered, split-left, split-right',
      'signInScreen.background.imageUrl is not a known field',
      'signInScreen.background.image is needed for the type "image"',
      'signInScreen.background.from is a colour as three channels, such as "126 34 206"',
      'signInScreen.background.overlay is a whole number from 0 to 100',
      'signInScreen.background.angle is a whole number from 0 to 360',
    ])
  })

  it('refuses a path that leaves the public files', () => {
    for (const logo of [
      '//cdn.test/logo.svg',
      '/..\\logo.svg',
      '/../logo.svg',
      'logo.svg',
      '/logo.svg?v=2',
      '/_marcapony/logo.svg',
    ]) {
      expect(
        signInProblems({ manifest: 2, placement: 'portal', signInScreen: { logo } }),
      ).toHaveLength(1)
    }
  })
})

describe('signInWarnings', () => {
  it('says nothing without signIn', () => {
    expect(signInWarnings({ manifest: 2, placement: 'public' })).toEqual([])
    expect(signInWarnings({ manifest: 2, placement: 'portal' })).toEqual([])
  })

  it('points a public app with optional sign-in to accounts', () => {
    expect(signInWarnings({ manifest: 2, placement: 'public', signIn: 'optional' })).toEqual([
      'signIn is replaced by "accounts" and will be removed: with "accounts": "customers" a public app\'s sign-in is always optional, so remove "signIn"',
    ])
  })

  it('points a portal app with optional sign-in to a public app with portal accounts', () => {
    const [warning] = signInWarnings({ manifest: 2, placement: 'portal', signIn: 'optional' })
    expect(warning).toContain('"placement": "public" with "accounts": "customers"')
  })

  it('tells a portal app that required sign-in is the default', () => {
    expect(signInWarnings({ manifest: 2, placement: 'portal', signIn: 'required' })).toEqual([
      'signIn is replaced by "accounts" and will be removed: a portal app always requires sign-in, so remove "signIn"',
    ])
  })

  it('leaves refused values to the problems', () => {
    expect(signInWarnings({ manifest: 2, placement: 'public', signIn: 'required' })).toEqual([])
    expect(signInWarnings({ manifest: 2, placement: 'dashboard', signIn: 'optional' })).toEqual([])
    expect(signInWarnings({ manifest: 2, placement: 'portal', signIn: 'never' })).toEqual([])
    expect(signInWarnings({ placement: 'portal', signIn: 'optional' })).toEqual([])
  })
})

describe('the published schema', () => {
  const schema = JSON.parse(
    readFileSync(new URL('../../manifest.schema.json', import.meta.url), 'utf8'),
  ) as { properties: Record<string, { enum?: string[]; properties?: Record<string, unknown> }> }

  it('describes the sign-in fields', () => {
    expect(schema.properties.accounts?.enum).toEqual(['none', 'customers', 'portal'])
    expect(schema.properties.signIn?.enum).toEqual(['required', 'optional'])
    expect(Object.keys(schema.properties.signInScreen?.properties ?? {}).sort()).toEqual([
      'background',
      'layout',
      'logo',
      'text',
      'title',
    ])
  })
})

describe('deploy', () => {
  let cwd: string

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'marcapony-sign-in-'))
  })

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true })
  })

  it('stops before the build when the sign-in fields are wrong', async () => {
    writeFileSync(
      join(cwd, 'marcapony.json'),
      JSON.stringify({
        manifest: 2,
        app: 'game',
        build: 'exit 1',
        placement: 'public',
        signIn: 'optional',
      }),
    )
    const calls: string[] = []
    const failure = await runDeployDetailed({
      cwd,
      env: { MARCAPONY_API_KEY: 'mpk_x' },
      log: () => {},
      fetchImpl: (async (url: string | URL | Request) => {
        calls.push(String(url))
        return new Response('{}', { status: 500 })
      }) as typeof globalThis.fetch,
    }).catch((err: unknown) => err)
    expect(failure).toBeInstanceOf(CliError)
    expect((failure as CliError).message).toContain('signIn needs "accounts": "customers"')
    expect(calls).toEqual([])
  })
})

describe('deploy warnings', () => {
  let cwd: string

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'marcapony-sign-in-warn-'))
  })

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true })
  })

  it('warns about signIn before anything else runs', async () => {
    writeFileSync(
      join(cwd, 'marcapony.json'),
      JSON.stringify({
        manifest: 2,
        app: 'game',
        build: 'exit 1',
        placement: 'public',
        accounts: 'portal',
        signIn: 'optional',
      }),
    )
    const lines: string[] = []
    await runDeployDetailed({
      cwd,
      env: { MARCAPONY_API_KEY: 'mpk_x' },
      log: (line: string) => {
        lines.push(line)
      },
      fetchImpl: (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch,
    }).catch(() => {})
    expect(lines[0]).toStartWith('Warning: signIn is replaced by "accounts"')
  })
})
