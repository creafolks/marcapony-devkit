import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CliError } from '../api'
import { runDeployDetailed } from '../deploy'
import { signInProblems } from '../sign-in'

describe('signInProblems', () => {
  it('accepts a file without the fields', () => {
    expect(signInProblems({})).toEqual([])
    expect(signInProblems({ manifest: 2, placement: 'public' })).toEqual([])
  })

  it('accepts optional sign-in and a full screen on a portal app', () => {
    expect(
      signInProblems({
        manifest: 2,
        placement: 'portal',
        signIn: 'optional',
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

  it('refuses the fields on a public app', () => {
    expect(signInProblems({ manifest: 2, placement: 'public', signIn: 'optional' })).toEqual([
      'signIn needs "placement": "portal"',
    ])
    expect(signInProblems({ manifest: 2, placement: 'public', signInScreen: {} })).toEqual([
      'signInScreen needs "placement": "portal"',
    ])
  })

  it('refuses the fields in the first format, which cannot carry them', () => {
    expect(signInProblems({ placement: 'portal', signIn: 'optional', signInScreen: {} })).toEqual([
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

describe('the published schema', () => {
  const schema = JSON.parse(
    readFileSync(new URL('../../manifest.schema.json', import.meta.url), 'utf8'),
  ) as { properties: Record<string, { enum?: string[]; properties?: Record<string, unknown> }> }

  it('describes the sign-in fields', () => {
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
    expect((failure as CliError).message).toContain('signIn needs "placement": "portal"')
    expect(calls).toEqual([])
  })
})
