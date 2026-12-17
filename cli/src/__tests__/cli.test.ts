import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main, parseArgs } from '../index'
import { cliEnvOfApiRoot, parseEnvLines, resolveApiRoot, upsertEnvLines } from '../config'
import { collectAssets, contentTypeFor, isIgnoredAsset, parseAssetsIgnore } from '../assets'
import { cliEnvOfPairingCode, runLink } from '../link'
import { readSavedCliEnv, saveCliEnv, saveLoginCliEnv } from '../cli-env'
import { runDeploy, TEST_MODE_NOTICE } from '../deploy'
import { PRODUCTION_HELD_NOTICE } from '../requests'
import {
  collectSourceFiles,
  MAX_SOURCE_BYTES,
  pushSource,
  scanForSecrets,
  SourceTooLargeError,
} from '../source'
import { renderAgents, upsertAgentsBlock, AGENTS_BEGIN, AGENTS_END } from '../agents'
import type { Capability } from '../api'

const CAP_FIXTURE: Capability = {
  id: 'reservations.create',
  scope: 'reservations:write',
  method: 'POST',
  path: '/reservations',
  summary: 'Create a reservation (booking).',
  sdk: 'mp.reservations.create(input, { idempotencyKey })',
  input: 'CreateReservationInput { customerName: string; customerEmail: string }',
  response: 'Reservation { id }',
  idempotent: true,
  requiresPlugin: null,
  notes: ['Pass a stable idempotencyKey so a retried create does not double-book.'],
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/**
 * Answers in order from `responses`. The sync routes
 * (source-head, validate, grant close, key retirement, key info) answer from `routes` instead and are not
 * recorded in `calls`; by default they behave like a platform older than the
 * sync rule (404), so these tests cover the deploy as it was.
 */
function makeFetch(
  responses: Response[],
  routes: Record<string, () => Response> = {},
): {
  fetch: typeof fetch
  calls: Array<{ url: string; init: RequestInit }>
  syncCalls: Array<{ url: string; init: RequestInit }>
} {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const syncCalls: Array<{ url: string; init: RequestInit }> = []
  const defaults: Record<string, () => Response> = {
    '/source-head': () => jsonResponse({ error: { code: 'not_found', message: 'nope' } }, 404),
    '/validate': () => jsonResponse({ error: { code: 'not_found', message: 'nope' } }, 404),
    '/close': () => jsonResponse({ data: { outcome: 'ok', headAfter: null } }),
    // A platform older than key rotation; the rotation tests answer it themselves.
    '/retire-previous': () => jsonResponse({ error: { code: 'not_found', message: 'nope' } }, 404),
    '/keys/current': () => jsonResponse({ error: { code: 'not_found', message: 'nope' } }, 404),
    '/ext/v1/me': () => jsonResponse({ error: { code: 'not_found', message: 'nope' } }, 404),
  }
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    const route = Object.entries({ ...defaults, ...routes }).find(([suffix]) => u.endsWith(suffix))
    if (route) {
      syncCalls.push({ url: u, init: init ?? {} })
      return route[1]()
    }
    calls.push({ url: u, init: init ?? {} })
    const next = responses.shift()
    if (!next) throw new Error('unexpected extra request')
    return next
  }) as typeof fetch
  return { fetch: impl, calls, syncCalls }
}

/** A version 1 manifest, as projects linked before version 2 have. */
const V1 = {
  app: 'transfer-app',
  build: 'echo build',
  worker: 'dist/index.js',
  assets: 'dist/client',
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'marcapony-cli-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('parseArgs', () => {
  it('splits the command namespace from flags', () => {
    const { command, flags } = parseArgs(['app', 'deploy', '--cli-env', 'staging', '--help'])
    expect(command).toEqual(['app', 'deploy'])
    expect(flags['cli-env']).toBe('staging')
    expect(flags.help).toBe(true)
  })

  it('never lets --no-source swallow the word after it', () => {
    const { command, flags } = parseArgs(['--no-source', 'app', 'deploy'])
    expect(command).toEqual(['app', 'deploy'])
    expect(flags['no-source']).toBe(true)
  })
})

describe('--version', () => {
  it('prints the version this package was published as', async () => {
    // The constant and package.json drifted once already (0.1.0 vs 0.1.4), and
    // the number a bug report quotes came from the constant.
    const pkg = JSON.parse(readFileSync(join(import.meta.dir, '../../package.json'), 'utf8')) as {
      version: string
    }
    const printed: string[] = []
    const log = console.log
    console.log = (message: unknown): void => void printed.push(String(message))
    try {
      expect(await main(['--version'])).toBe(0)
    } finally {
      console.log = log
    }
    expect(printed).toEqual([pkg.version])
  })
})

describe('resolveApiRoot', () => {
  it('defaults to production and maps the known env names', () => {
    expect(resolveApiRoot()).toBe('https://api.marcapony.com')
    expect(resolveApiRoot('production')).toBe('https://api.marcapony.com')
    expect(resolveApiRoot('staging')).toBe('https://staging-api.marcapony.com')
    expect(resolveApiRoot('local')).toBe('http://localhost:4000')
  })

  it('rejects an unknown env name instead of accepting an arbitrary URL', () => {
    expect(() => resolveApiRoot('https://evil.example.com')).toThrow('Unknown environment')
    expect(() => resolveApiRoot('prod')).toThrow('Unknown environment')
  })
})

describe('upsertEnvLines', () => {
  it('replaces existing keys in place and preserves comments', () => {
    const out = upsertEnvLines('# comment\nOTHER=1\nMARCAPONY_API_KEY=old\n', {
      MARCAPONY_API_KEY: 'new',
    })
    expect(out).toContain('# comment')
    expect(out).toContain('OTHER=1')
    expect(out).toContain('MARCAPONY_API_KEY=new')
    expect(out).not.toContain('old')
  })

  it('appends missing keys', () => {
    const out = upsertEnvLines('OTHER=1', { MARCAPONY_API_KEY: 'k', MARCAPONY_API_URL: 'u' })
    const parsed = parseEnvLines(out)
    expect(parsed.OTHER).toBe('1')
    expect(parsed.MARCAPONY_API_KEY).toBe('k')
    expect(parsed.MARCAPONY_API_URL).toBe('u')
  })

  it('writes into an empty file', () => {
    expect(parseEnvLines(upsertEnvLines('', { A: 'b' })).A).toBe('b')
  })
})

describe('contentTypeFor', () => {
  it('maps common web extensions and falls back to octet-stream', () => {
    expect(contentTypeFor('index.html')).toBe('text/html')
    expect(contentTypeFor('app.js')).toBe('text/javascript')
    expect(contentTypeFor('logo.svg')).toBe('image/svg+xml')
    expect(contentTypeFor('weird.zzz')).toBe('application/octet-stream')
  })
})

describe('assets ignore', () => {
  it('parses .assetsignore, skipping comments and blanks', () => {
    expect(parseAssetsIgnore('# c\n\nwrangler.json\n.dev.vars\n./private/\n')).toEqual([
      'wrangler.json',
      '.dev.vars',
      'private',
    ])
  })

  it('never serves secrets or the ignore file itself, whatever the build emitted', () => {
    expect(isIgnoredAsset('/.dev.vars', [])).toBe(true)
    expect(isIgnoredAsset('/.assetsignore', [])).toBe(true)
    expect(isIgnoredAsset('/wrangler.json', [])).toBe(true)
    expect(isIgnoredAsset('/index.html', [])).toBe(false)
  })

  it('matches listed files and anything under a listed directory', () => {
    expect(isIgnoredAsset('/private/secret.txt', ['private'])).toBe(true)
    expect(isIgnoredAsset('/notes.txt', ['notes.txt'])).toBe(true)
    expect(isIgnoredAsset('/public/app.js', ['private'])).toBe(false)
  })

  it('excludes ignored files when walking a real directory', () => {
    mkdirSync(join(dir, 'assets', 'private'), { recursive: true })
    writeFileSync(join(dir, 'assets', 'index.html'), '<html></html>')
    writeFileSync(join(dir, 'assets', '.assetsignore'), 'wrangler.json\n.dev.vars\nprivate\n')
    writeFileSync(join(dir, 'assets', '.dev.vars'), 'MARCAPONY_API_KEY=mpk_leak')
    writeFileSync(join(dir, 'assets', 'private', 'notes.txt'), 'secret')

    const collected = collectAssets(join(dir, 'assets'))
    expect(collected.map((a) => a.path)).toEqual(['/index.html'])
  })
})

describe('runLink', () => {
  it('keeps an existing .dev.vars and creates a version 2 marcapony.json', async () => {
    writeFileSync(join(dir, '.dev.vars'), 'EXISTING=1\n')
    const { fetch: fetchImpl, calls } = makeFetch([
      jsonResponse({
        appSlug: 'transfer-app',
        environmentName: 'test',
        key: 'mpk_secret',
        baseUrl: 'http://localhost:4000/ext/v1',
      }),
      jsonResponse({ data: [CAP_FIXTURE] }),
    ])

    await runLink({
      cwd: dir,
      code: 'mpl_code',
      cliEnv: 'local',
      env: {},
      fetchImpl,
      log: () => {},
    })

    expect(calls[0]?.url).toBe('http://localhost:4000/apps/link')
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ code: 'mpl_code' })
    expect(calls[1]?.url).toBe('http://localhost:4000/ext/v1/capabilities')

    const env = parseEnvLines(readFileSync(join(dir, '.dev.vars'), 'utf8'))
    expect(env.MARCAPONY_API_KEY).toBe('mpk_secret')
    expect(env.MARCAPONY_API_URL).toBe('http://localhost:4000/ext/v1')
    expect(env.EXISTING).toBe('1')

    const config = JSON.parse(readFileSync(join(dir, 'marcapony.json'), 'utf8'))
    expect(config.app).toBe('transfer-app')
    expect(config.build).toBe('bun run build')
    expect(config.manifest).toBe(2)
    expect(config.server).toBe('dist/server/index.js')
    expect(config.runtime).toBe('2026-10')
    expect(config.worker).toBeUndefined()

    // AGENTS.md is written with the app's scope-filtered operations.
    const agents = readFileSync(join(dir, 'AGENTS.md'), 'utf8')
    expect(agents).toContain('# Marcapony integration — transfer-app')
    expect(agents).toContain('reservations.create')
    expect(agents).toContain('mp.reservations.create(input, { idempotencyKey })')
    // The secret key must never leak into AGENTS.md.
    expect(agents).not.toContain('mpk_secret')
  })

  it('keeps placement, permissions and collections from an existing marcapony.json', async () => {
    const permissions = [{ id: 'view', label: 'View', grants: ['reservations.own.read'] }]
    const collections = [{ name: 'entries', read: 'own', write: 'own' }]
    writeFileSync(
      join(dir, 'marcapony.json'),
      JSON.stringify({
        build: 'bun run build',
        worker: 'dist/w.js',
        placement: 'portal',
        permissions,
        collections,
      }),
    )
    const { fetch: fetchImpl } = makeFetch([
      jsonResponse({
        appSlug: 'transfer-app',
        environmentName: 'test',
        key: 'mpk_secret',
        baseUrl: 'http://localhost:4000/ext/v1',
      }),
      jsonResponse({ data: [CAP_FIXTURE] }),
    ])

    await runLink({
      cwd: dir,
      code: 'mpl_code',
      cliEnv: 'local',
      env: {},
      fetchImpl,
      log: () => {},
    })

    const config = JSON.parse(readFileSync(join(dir, 'marcapony.json'), 'utf8'))
    expect(config.app).toBe('transfer-app')
    expect(config.worker).toBe('dist/w.js')
    expect(config.placement).toBe('portal')
    expect(config.permissions).toEqual(permissions)
    expect(config.collections).toEqual(collections)
  })

  // .dev.vars holds a live key with the app's data scopes plus apps:deploy;
  // linking inside a project that never ignored it would publish the tenant's
  // credential on the next commit.
  it('writes the key into .env.local and ignores it first', async () => {
    const { fetch: fetchImpl } = makeFetch([
      jsonResponse({
        appSlug: 'transfer-app',
        environmentName: 'test',
        key: 'mpk_secret',
        baseUrl: 'http://localhost:4000/ext/v1',
      }),
      jsonResponse({ data: [CAP_FIXTURE] }),
    ])

    await runLink({
      cwd: dir,
      code: 'mpl_code',
      cliEnv: 'local',
      env: {},
      fetchImpl,
      log: () => {},
    })

    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toContain('.env.local')
    expect(parseEnvLines(readFileSync(join(dir, '.env.local'), 'utf8')).MARCAPONY_API_KEY).toBe(
      'mpk_secret',
    )
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toContain('`.env.local`')
  })

  it('does not duplicate an existing .dev.vars ignore entry', async () => {
    writeFileSync(join(dir, '.gitignore'), 'node_modules\n.dev.vars\n')
    const { fetch: fetchImpl } = makeFetch([
      jsonResponse({
        appSlug: 'transfer-app',
        environmentName: 'test',
        key: 'mpk_secret',
        baseUrl: 'http://localhost:4000/ext/v1',
      }),
      jsonResponse({ data: [CAP_FIXTURE] }),
    ])

    await runLink({
      cwd: dir,
      code: 'mpl_code',
      cliEnv: 'local',
      env: {},
      fetchImpl,
      log: () => {},
    })

    const ignore = readFileSync(join(dir, '.gitignore'), 'utf8')
    expect(ignore.match(/^\.dev\.vars$/gm)?.length).toBe(1)
  })

  it('does not fail the link when the capabilities fetch errors', async () => {
    const { fetch: fetchImpl } = makeFetch([
      jsonResponse({
        appSlug: 'transfer-app',
        environmentName: 'test',
        key: 'mpk_secret',
        baseUrl: 'http://localhost:4000/ext/v1',
      }),
      jsonResponse({ error: { code: 'server_error', message: 'nope' } }, 500),
    ])

    await runLink({
      cwd: dir,
      code: 'mpl_code',
      cliEnv: 'local',
      env: {},
      fetchImpl,
      log: () => {},
    })

    // The key + config still landed; AGENTS.md is simply skipped.
    expect(parseEnvLines(readFileSync(join(dir, '.env.local'), 'utf8')).MARCAPONY_API_KEY).toBe(
      'mpk_secret',
    )
    expect(existsSync(join(dir, 'AGENTS.md'))).toBe(false)
  })

  it('prompts for the code and keeps the rest of an existing config', async () => {
    writeFileSync(
      join(dir, 'marcapony.json'),
      JSON.stringify({ app: 'transfer-app', build: 'npm run build', worker: 'out/worker.js' }),
    )
    const { fetch: fetchImpl } = makeFetch([
      jsonResponse({
        appSlug: 'transfer-app',
        environmentName: 'test',
        key: 'mpk_secret',
        baseUrl: 'http://localhost:4000/ext/v1',
      }),
    ])
    const lines: string[] = []

    await runLink({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      fetchImpl,
      prompt: async () => 'mpl_prompted',
      log: (m) => lines.push(m),
    })

    const config = JSON.parse(readFileSync(join(dir, 'marcapony.json'), 'utf8'))
    expect(config.app).toBe('transfer-app')
    expect(config.build).toBe('npm run build')
    expect(config.worker).toBe('out/worker.js')
    expect(lines.some((line) => line.includes('updated from'))).toBe(false)
  })

  it('names the linked app, not the one a copied manifest still names', async () => {
    writeFileSync(
      join(dir, 'marcapony.json'),
      JSON.stringify({ app: 'other-app', build: 'npm run build', worker: 'out/worker.js' }),
    )
    const { fetch: fetchImpl } = makeFetch([
      jsonResponse({
        appSlug: 'meet',
        environmentName: 'production',
        key: 'mpk_secret',
        baseUrl: 'http://localhost:4000/ext/v1',
      }),
    ])
    const lines: string[] = []

    await runLink({
      cwd: dir,
      code: 'mpl_code',
      cliEnv: 'local',
      env: {},
      fetchImpl,
      log: (m) => lines.push(m),
    })

    const config = JSON.parse(readFileSync(join(dir, 'marcapony.json'), 'utf8'))
    expect(config.app).toBe('meet')
    expect(config.worker).toBe('out/worker.js')
    expect(lines).toContain('Linked to meet (production).')
    expect(lines).toContain('  marcapony.json "app" updated from "other-app" to "meet"')
    expect(lines.join('\n')).not.toContain('Linked to other-app')
  })

  it('prints which platform the folder is linked to', async () => {
    const { fetch: fetchImpl } = makeFetch([
      jsonResponse({
        appSlug: 'meet',
        environmentName: 'test',
        key: 'mpk_secret',
        baseUrl: 'http://localhost:4000/ext/v1',
      }),
    ])
    const lines: string[] = []

    await runLink({
      cwd: dir,
      code: 'mpl_loc_abcdefghijklmnopqrstuvwx',
      cliEnv: 'local',
      env: {},
      fetchImpl,
      log: (m) => lines.push(m),
    })

    expect(lines).toContain('  Platform       local (http://localhost:4000)')
  })

  it('names the platform a pairing code is for and never sends it to another one', async () => {
    const { fetch: fetchImpl, calls } = makeFetch([])
    const error = await runLink({
      cwd: dir,
      code: 'mpl_stg_abcdefghijklmnopqrstuvwx',
      env: {},
      fetchImpl,
      log: () => {},
    }).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('issued by the staging platform')
    expect((error as Error).message).toContain('--cli-env staging')
    expect((error as Error).message).not.toContain('abcdefghijklmnopqrstuvwx')
    expect(calls).toHaveLength(0)
  })

  it('reads only the pairing code prefix', () => {
    expect(cliEnvOfPairingCode('mpl_prd_abc')).toBe('production')
    expect(cliEnvOfPairingCode('mpl_stg_abc')).toBe('staging')
    expect(cliEnvOfPairingCode('mpl_loc_abc')).toBe('local')
    expect(cliEnvOfPairingCode('mpl_abcdef')).toBeUndefined()
    expect(cliEnvOfPairingCode('mpl_xyz_abc')).toBeUndefined()
  })

  it('surfaces the generic exchange failure', async () => {
    const { fetch: fetchImpl } = makeFetch([
      jsonResponse({ error: 'Invalid or expired pairing code' }, 400),
    ])
    await expect(
      runLink({ cwd: dir, code: 'bad', env: {}, fetchImpl, log: () => {} }),
    ).rejects.toThrow('Invalid or expired pairing code')
  })
})

describe('runDeploy', () => {
  function scaffold(config: Record<string, unknown> = {}): void {
    mkdirSync(join(dir, 'dist', 'client'), { recursive: true })
    writeFileSync(join(dir, 'dist', 'index.js'), 'export default {}')
    writeFileSync(join(dir, 'dist', 'client', 'index.html'), '<html></html>')
    writeFileSync(join(dir, '.dev.vars'), 'MARCAPONY_API_KEY=mpk_secret\n')
    writeFileSync(
      join(dir, 'marcapony.json'),
      JSON.stringify({
        app: 'transfer-app',
        build: 'echo build',
        worker: 'dist/index.js',
        assets: 'dist/client',
        ...config,
      }),
    )
  }

  it('builds, uploads the worker + assets, and reports the live hostname', async () => {
    scaffold()
    const { fetch: fetchImpl, calls } = makeFetch([
      jsonResponse(
        {
          data: {
            id: 'dep-1',
            status: 'live',
            hostname: 'transfer-app--acme.staging.marcapony.com',
            error: null,
          },
        },
        201,
      ),
    ])
    const built: string[] = []

    const result = await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: (cmd) => built.push(cmd),
      log: () => {},
    })

    expect(built).toEqual(['echo build'])
    expect(result.hostname).toBe('transfer-app--acme.staging.marcapony.com')
    expect(calls[0]?.url).toBe('http://localhost:4000/ext/v1/deployments')

    const headers = calls[0]?.init.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer mpk_secret')

    const body = JSON.parse(String(calls[0]?.init.body))
    expect(body.worker.encoding).toBe('base64')
    expect(Buffer.from(body.worker.content, 'base64').toString()).toBe('export default {}')
    expect(body.assets).toHaveLength(1)
    expect(body.assets[0].path).toBe('/index.html')
    expect(body.assets[0].contentType).toBe('text/html')
    // Stateless rule: the CLI never sends bindings.
    expect(body.bindings).toBeUndefined()
  })

  it('sends placement and permissions from marcapony.json, and nothing when they are absent', async () => {
    scaffold({
      placement: 'portal',
      permissions: [
        { id: 'view', label: 'View', grants: ['reservations.own.read'] },
        { id: 'approve', label: 'Approve' },
      ],
      portal: { title: 'Bookings', icon: 'calendar', sortOrder: 2 },
    })
    const live = () =>
      jsonResponse({ data: { id: 'dep-1', status: 'live', hostname: null, error: null } }, 201)
    const first = makeFetch([live()])
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl: first.fetch,
      runBuild: () => {},
      log: () => {},
    })
    const body = JSON.parse(String(first.calls[0]?.init.body))
    expect(body.placement).toBe('portal')
    expect(body.permissions).toEqual([
      { id: 'view', label: 'View', grants: ['reservations.own.read'] },
      { id: 'approve', label: 'Approve', grants: [] },
    ])
    expect(body.portal).toEqual({ title: 'Bookings', icon: 'calendar', sortOrder: 2 })

    scaffold()
    const second = makeFetch([live()])
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl: second.fetch,
      runBuild: () => {},
      log: () => {},
    })
    const plain = JSON.parse(String(second.calls[0]?.init.body))
    expect(plain.placement).toBeUndefined()
    expect(plain.permissions).toBeUndefined()
    expect(plain.portal).toBeUndefined()
  })

  it('polls while the deployment is still uploading', async () => {
    scaffold()
    const { fetch: fetchImpl, calls } = makeFetch([
      jsonResponse(
        { data: { id: 'dep-1', status: 'uploading', hostname: null, error: null } },
        201,
      ),
      jsonResponse({
        data: { id: 'dep-1', status: 'live', hostname: 'a--b.staging.marcapony.com', error: null },
      }),
    ])

    const result = await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      sleep: async () => {},
      log: () => {},
    })

    expect(result.status).toBe('live')
    expect(calls[1]?.url).toBe('http://localhost:4000/ext/v1/deployments/dep-1')
  })

  it('throws with the surfaced cause when the deploy failed', async () => {
    scaffold()
    const { fetch: fetchImpl } = makeFetch([
      jsonResponse(
        {
          data: {
            id: 'dep-1',
            status: 'failed',
            hostname: null,
            error: 'script-upload: bad module',
          },
        },
        201,
      ),
    ])

    await expect(
      runDeploy({
        cwd: dir,
        cliEnv: 'local',
        env: {},
        source: false,
        fetchImpl,
        runBuild: () => {},
        log: () => {},
      }),
    ).rejects.toThrow('script-upload: bad module')
  })

  function liveAt(hostname: string, extra: Record<string, unknown> = {}): Response {
    return jsonResponse(
      { data: { id: 'dep-1', status: 'live', hostname, error: null, ...extra } },
      201,
    )
  }

  it('prints Live only once the new address answers', async () => {
    scaffold()
    const probes: Response[] = [
      new Response('not found', { status: 404, headers: { 'x-marcapony-site': 'unknown-host' } }),
      new Response('error', { status: 530 }),
      new Response('<html></html>', { status: 200 }),
    ]
    let probed = 0
    const { fetch: fetchImpl } = makeFetch([liveAt('meet.example.com')], {
      'meet.example.com/': () => {
        probed++
        const next = probes.shift()
        if (!next) throw new Error('no more probes')
        return next
      },
    })
    const slept: number[] = []
    const lines: string[] = []

    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      sleep: async (ms) => {
        slept.push(ms)
      },
      log: (m) => lines.push(m),
      waitForAddress: true,
    })

    expect(probed).toBe(3)
    expect(slept.length).toBeGreaterThanOrEqual(2)
    expect(lines).toContain('Live: https://meet.example.com')
    expect(lines.some((line) => line.startsWith('Deployed.'))).toBe(false)
    expect(lines).not.toContain(TEST_MODE_NOTICE)
  })

  it('says the address may take a while when it never answers, and succeeds', async () => {
    scaffold()
    let probed = 0
    const { fetch: fetchImpl } = makeFetch([liveAt('meet.example.com')], {
      'meet.example.com/': () => {
        probed++
        throw new TypeError('getaddrinfo ENOTFOUND meet.example.com')
      },
    })
    const lines: string[] = []

    const result = await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      sleep: async () => {},
      log: (m) => lines.push(m),
      waitForAddress: true,
    })

    expect(result.status).toBe('live')
    expect(probed).toBeGreaterThan(1)
    expect(lines).toContain(
      'Deployed. The address https://meet.example.com may take a few minutes to start answering.',
    )
    expect(lines.some((line) => line.startsWith('Live:'))).toBe(false)
  })

  it('never waits for a local address', async () => {
    scaffold()
    const { fetch: fetchImpl } = makeFetch([liveAt('localhost:8787')])
    const lines: string[] = []

    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      sleep: async () => {
        throw new Error('should not wait')
      },
      log: (m) => lines.push(m),
      waitForAddress: true,
    })

    expect(lines).toContain('Live: http://localhost:8787')
  })

  it('says test mode is on after the address', async () => {
    scaffold()
    const { fetch: fetchImpl } = makeFetch([liveAt('meet.example.com', { testMode: true })], {
      'meet.example.com/': () => new Response('ok', { status: 200 }),
    })
    const lines: string[] = []

    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      sleep: async () => {},
      log: (m) => lines.push(m),
      waitForAddress: true,
    })

    const live = lines.indexOf('Live: https://meet.example.com')
    expect(live).toBeGreaterThanOrEqual(0)
    expect(lines[live + 1]).toBe(
      'Test mode is on: requests are marked as tests. Turn it off on the app page in the panel when you go live.',
    )
  })

  it('says nothing about test mode when it is off', async () => {
    scaffold()
    const { fetch: fetchImpl } = makeFetch([liveAt('meet.example.com', { testMode: false })])
    const lines: string[] = []

    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      log: (m) => lines.push(m),
    })

    expect(lines).toContain('Live: https://meet.example.com')
    expect(lines).not.toContain(TEST_MODE_NOTICE)
  })

  it('prints what the deploy granted, what waits for the owner and the app page', async () => {
    scaffold()
    const { fetch: fetchImpl } = makeFetch([
      liveAt('meet.example.com', {
        requests: {
          granted: ['products:read'],
          pending: [
            { kind: 'scope', value: 'customers:read', reason: 'Show past bookings' },
            { kind: 'placement', value: 'portal', dataAccess: 'customer' },
          ],
          removed: ['orders:read'],
          appPageUrl: 'https://app.example.com/business/apps/a1?tab=setup',
        },
      }),
    ])
    const lines: string[] = []

    const result = await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      log: (m) => lines.push(m),
    })

    expect(lines).toContain('  Granted: products:read')
    expect(lines).toContain('    - scope customers:read ("Show past bookings")')
    expect(lines).toContain('    - placement portal, data access customer')
    expect(lines).toContain('  Removed (no longer declared): orders:read')
    expect(lines).toContain(
      '  The business owner approves them on the app page in the dashboard: https://app.example.com/business/apps/a1?tab=setup',
    )
    expect(result.requests?.granted).toEqual(['products:read'])
  })

  it('says a held app is only on its preview address', async () => {
    scaffold()
    const { fetch: fetchImpl } = makeFetch([
      liveAt('preview--env1.example.com', {
        url: 'https://preview--env1.example.com',
        productionHeld: true,
      }),
    ])
    const lines: string[] = []

    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      log: (m) => lines.push(m),
    })

    expect(lines).toContain('Preview: https://preview--env1.example.com')
    expect(lines).toContain(PRODUCTION_HELD_NOTICE)
    expect(lines.some((line) => line.startsWith('Live'))).toBe(false)
  })

  it('refuses apiScopes in a version 1 manifest before the build', async () => {
    scaffold({ apiScopes: ['products:read'] })
    const { fetch: fetchImpl, calls } = makeFetch([])
    const built: string[] = []

    await expect(
      runDeploy({
        cwd: dir,
        cliEnv: 'local',
        env: {},
        source: false,
        fetchImpl,
        runBuild: (cmd) => built.push(cmd),
        log: () => {},
      }),
    ).rejects.toThrow('apiScopes needs "manifest": 2')
    expect(built).toEqual([])
    expect(calls).toHaveLength(0)
  })

  it('prints no permissions block when the platform sends no requests', async () => {
    scaffold()
    const { fetch: fetchImpl } = makeFetch([liveAt('meet.example.com')])
    const lines: string[] = []

    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      log: (m) => lines.push(m),
    })

    expect(lines).not.toContain('Permissions:')
    expect(lines).not.toContain(PRODUCTION_HELD_NOTICE)
  })

  it('prints the address the platform reports and waits for that address', async () => {
    scaffold()
    let probed = 0
    const { fetch: fetchImpl } = makeFetch(
      [liveAt('meet.example.com', { url: 'https://example.com/_apps/booking/' })],
      {
        'example.com/_apps/booking/': () => {
          probed++
          return new Response('ok', { status: 200 })
        },
      },
    )
    const lines: string[] = []

    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      sleep: async () => {},
      log: (m) => lines.push(m),
      waitForAddress: true,
    })

    expect(probed).toBe(1)
    expect(lines).toContain('Live: https://example.com/_apps/booking/')
    expect(lines).not.toContain('Live: https://meet.example.com')
  })

  it('prints the reported address when there is no hostname', async () => {
    scaffold()
    const { fetch: fetchImpl } = makeFetch([
      liveAt(null as unknown as string, { url: 'https://example.com/_apps/booking/' }),
    ])
    const lines: string[] = []

    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      log: (m) => lines.push(m),
    })

    expect(lines).toContain('Live: https://example.com/_apps/booking/')
  })

  it('rewrites the manifest app from the reported slug and says so like link does', async () => {
    scaffold()
    const { fetch: fetchImpl } = makeFetch([
      liveAt('meet.example.com', { appSlug: 'renamed-app', url: 'https://meet.example.com/' }),
    ])
    const lines: string[] = []

    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      log: (m) => lines.push(m),
    })

    const written = JSON.parse(readFileSync(join(dir, 'marcapony.json'), 'utf8'))
    expect(written.app).toBe('renamed-app')
    expect(written.build).toBe('echo build')
    expect(lines).toContain('  marcapony.json "app" updated from "transfer-app" to "renamed-app"')
    expect(lines).toContain('Live: https://meet.example.com/')
  })

  it('leaves the manifest alone when the reported slug matches or is absent', async () => {
    scaffold()
    const before = readFileSync(join(dir, 'marcapony.json'), 'utf8')
    const same = makeFetch([liveAt('meet.example.com', { appSlug: 'transfer-app' })])
    const lines: string[] = []
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl: same.fetch,
      runBuild: () => {},
      log: (m) => lines.push(m),
    })
    const absent = makeFetch([liveAt('meet.example.com')])
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl: absent.fetch,
      runBuild: () => {},
      log: (m) => lines.push(m),
    })

    expect(readFileSync(join(dir, 'marcapony.json'), 'utf8')).toBe(before)
    expect(lines.some((line) => line.includes('"app" updated'))).toBe(false)
  })

  it('sends reservationInvites with the declarations, and nothing when it is not set', async () => {
    scaffold({ reservationInvites: true })
    const first = makeFetch([liveAt('meet.example.com')])
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl: first.fetch,
      runBuild: () => {},
      log: () => {},
    })
    expect(JSON.parse(String(first.calls[0]?.init.body)).reservationInvites).toBe(true)

    scaffold({ reservationInvites: false })
    const off = makeFetch([liveAt('meet.example.com')])
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl: off.fetch,
      runBuild: () => {},
      log: () => {},
    })
    expect(JSON.parse(String(off.calls[0]?.init.body)).reservationInvites).toBe(false)

    scaffold()
    const plain = makeFetch([liveAt('meet.example.com')])
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl: plain.fetch,
      runBuild: () => {},
      log: () => {},
    })
    expect('reservationInvites' in JSON.parse(String(plain.calls[0]?.init.body))).toBe(false)
  })

  it('waits for the app itself when the address is under a path', async () => {
    scaffold()
    const probes: Response[] = [
      new Response('This app is not available', {
        status: 404,
        headers: { 'x-marcapony-app': 'not-found' },
      }),
      new Response('This app is not available', {
        status: 404,
        headers: { 'x-marcapony-app': 'not-found' },
      }),
      new Response(null, {
        status: 302,
        headers: { location: 'https://example.com/_apps/booking/tr/' },
      }),
    ]
    let probed = 0
    const { fetch: fetchImpl } = makeFetch(
      [liveAt('meet.example.com', { url: 'https://example.com/_apps/booking/' })],
      {
        'example.com/_apps/booking/': () => {
          probed++
          const next = probes.shift()
          if (!next) throw new Error('no more probes')
          return next
        },
      },
    )
    const lines: string[] = []

    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      sleep: async () => {},
      log: (m) => lines.push(m),
      waitForAddress: true,
    })

    expect(probed).toBe(3)
    expect(lines).toContain('Live: https://example.com/_apps/booking/')
    expect(lines.some((line) => line.startsWith('Deployed.'))).toBe(false)
  })

  it('says the address may take a while when a path address only ever gets the platform not-found', async () => {
    scaffold()
    const { fetch: fetchImpl } = makeFetch(
      [liveAt('meet.example.com', { url: 'https://example.com/_apps/booking/' })],
      {
        'example.com/_apps/booking/': () =>
          new Response('This app is not available', {
            status: 404,
            headers: { 'x-marcapony-app': 'not-found' },
          }),
      },
    )
    const lines: string[] = []

    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      sleep: async () => {},
      log: (m) => lines.push(m),
      waitForAddress: true,
    })

    expect(lines).toContain(
      'Deployed. The address https://example.com/_apps/booking/ may take a few minutes to start answering.',
    )
  })

  it('never waits for a reported address on this machine', async () => {
    const urls = ['http://localhost:8787/', 'http://127.0.0.1:8787/_apps/a/', 'http://[::1]:8787/']
    for (const url of urls) {
      scaffold()
      const { fetch: fetchImpl } = makeFetch([liveAt('meet.example.com', { url })])
      const lines: string[] = []

      await runDeploy({
        cwd: dir,
        cliEnv: 'local',
        env: {},
        source: false,
        fetchImpl,
        runBuild: () => {},
        sleep: async () => {
          throw new Error('should not wait')
        },
        log: (m) => lines.push(m),
        waitForAddress: true,
      })

      expect(lines).toContain(`Live: ${url}`)
    }
  })

  it('falls back to the hostname when the reported address cannot be read', async () => {
    scaffold()
    const { fetch: fetchImpl } = makeFetch([liveAt('meet.example.com', { url: 'not a url' })])
    const lines: string[] = []

    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      log: (m) => lines.push(m),
    })

    expect(lines).toContain('Live: https://meet.example.com')
  })

  it('leaves the manifest alone when the deploy failed', async () => {
    scaffold()
    const before = readFileSync(join(dir, 'marcapony.json'), 'utf8')
    const { fetch: fetchImpl } = makeFetch([
      jsonResponse(
        {
          data: {
            id: 'dep-1',
            status: 'failed',
            hostname: null,
            appSlug: 'renamed-app',
            error: 'script-upload: bad module',
          },
        },
        201,
      ),
    ])

    await expect(
      runDeploy({
        cwd: dir,
        cliEnv: 'local',
        env: {},
        source: false,
        fetchImpl,
        runBuild: () => {},
        log: () => {},
      }),
    ).rejects.toThrow('script-upload: bad module')
    expect(readFileSync(join(dir, 'marcapony.json'), 'utf8')).toBe(before)
  })

  it('still succeeds, with a warning, when the manifest cannot be rewritten', async () => {
    scaffold()
    chmodSync(join(dir, 'marcapony.json'), 0o444)
    const { fetch: fetchImpl } = makeFetch([liveAt('meet.example.com', { appSlug: 'renamed-app' })])
    const lines: string[] = []

    const result = await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      log: (m) => lines.push(m),
    })

    expect(result.status).toBe('live')
    const warned = lines.some((line) => line.startsWith('Warning: the app is now named'))
    expect(warned).toBe(true)
    expect(lines).toContain('Live: https://meet.example.com')
    expect(JSON.parse(readFileSync(join(dir, 'marcapony.json'), 'utf8')).app).toBe('transfer-app')
  })

  it('refuses a reservationInvites that is not true or false before building', async () => {
    for (const value of ['true', 1, null]) {
      scaffold({ reservationInvites: value })
      const { fetch: fetchImpl } = makeFetch([liveAt('meet.example.com')])
      let built = false

      await expect(
        runDeploy({
          cwd: dir,
          cliEnv: 'local',
          env: {},
          source: false,
          fetchImpl,
          runBuild: () => {
            built = true
          },
          log: () => {},
        }),
      ).rejects.toThrow('"reservationInvites": it must be true or false')
      expect(built).toBe(false)
    }
  })

  it('refuses reservationInvites on a portal app before building', async () => {
    scaffold({ reservationInvites: true, placement: 'portal' })
    const { fetch: fetchImpl } = makeFetch([liveAt('meet.example.com')])
    let built = false

    await expect(
      runDeploy({
        cwd: dir,
        cliEnv: 'local',
        env: {},
        source: false,
        fetchImpl,
        runBuild: () => {
          built = true
        },
        log: () => {},
      }),
    ).rejects.toThrow('invite page has to be a public app')
    expect(built).toBe(false)
  })

  it('sends reservationInvites inside a version 2 manifest', async () => {
    mkdirSync(join(dir, 'dist', 'server'), { recursive: true })
    mkdirSync(join(dir, 'dist', 'client'), { recursive: true })
    writeFileSync(join(dir, 'dist', 'server', 'index.js'), 'export default {}')
    writeFileSync(join(dir, 'dist', 'client', 'index.html'), '<html></html>')
    writeFileSync(join(dir, '.env.local'), 'MARCAPONY_API_KEY=mpk_secret\n')
    writeFileSync(
      join(dir, 'marcapony.json'),
      JSON.stringify({
        manifest: 2,
        app: 'transfer-app',
        build: 'echo build',
        runtime: '2026-10',
        reservationInvites: true,
      }),
    )
    const { fetch: fetchImpl, calls } = makeFetch([liveAt('meet.example.com')])

    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      log: () => {},
    })

    expect(JSON.parse(String(calls[0]?.init.body)).manifest.reservationInvites).toBe(true)
  })

  it('refuses to deploy without a linked project', async () => {
    await expect(
      runDeploy({ cwd: dir, env: {}, runBuild: () => {}, log: () => {} }),
    ).rejects.toThrow('marcapony app link')
  })

  it('refuses to deploy without a key', async () => {
    scaffold()
    writeFileSync(join(dir, '.dev.vars'), 'OTHER=1\n')
    await expect(
      runDeploy({ cwd: dir, env: {}, runBuild: () => {}, log: () => {} }),
    ).rejects.toThrow('MARCAPONY_API_KEY')
  })
})

describe('renderAgents', () => {
  it('documents each capability with its sdk call, schemas and notes', () => {
    const md = renderAgents({ appName: 'transfer-app', capabilities: [CAP_FIXTURE] })
    expect(md.startsWith(AGENTS_BEGIN)).toBe(true)
    expect(md.trimEnd().endsWith(AGENTS_END)).toBe(true)
    expect(md).toContain('# Marcapony integration — transfer-app')
    expect(md).toContain('### reservations.create — Create a reservation (booking).')
    expect(md).toContain('`POST /reservations` · scope `reservations:write`')
    expect(md).toContain('mp.reservations.create(input, { idempotencyKey })')
    expect(md).toContain('- Input: `CreateReservationInput')
    expect(md).toContain('- Returns: `Reservation')
    expect(md).toContain('double-book')
    expect(md).toContain('npx marcapony app deploy')
  })

  it('explains the invite page declaration and the fragment contract', () => {
    const md = renderAgents({ appName: 'x', capabilities: [] })
    expect(md).toContain('"reservationInvites": true')
    expect(md).toContain('#invite=<token>')
    expect(md).toContain('mp.reservationInvites.get(token)')
  })

  it('notes the plugin requirement when present', () => {
    const md = renderAgents({
      appName: 'x',
      capabilities: [{ ...CAP_FIXTURE, id: 'orders.create', requiresPlugin: 'ecommerce' }],
    })
    expect(md).toContain('requires the `ecommerce` plugin')
  })

  it('marks an operation whose scope waits for the owner, and says only a person approves', () => {
    const md = renderAgents({
      appName: 'x',
      capabilities: [{ ...CAP_FIXTURE, pending: true }],
    })
    expect(md).toContain("scope `reservations:write` · waiting for the owner's approval")
    expect(md).toContain('apiScopes')
    expect(md).toContain('Only a person approves a request')
    expect(md).toContain('"Yayına al"')
  })

  it('handles an empty capability list', () => {
    const md = renderAgents({ appName: 'x', capabilities: [] })
    expect(md).toContain('No operations are listed')
  })
})

describe('upsertAgentsBlock', () => {
  const block = `${AGENTS_BEGIN}\nHELLO\n${AGENTS_END}`

  it('creates the block in an empty file', () => {
    expect(upsertAgentsBlock('', block)).toBe(`${block}\n`)
  })

  it('appends after existing content, preserving it', () => {
    const out = upsertAgentsBlock('# My notes\n', block)
    expect(out).toContain('# My notes')
    expect(out).toContain('HELLO')
  })

  it('replaces the block in place, keeping surrounding content', () => {
    const before = `top\n\n${AGENTS_BEGIN}\nOLD\n${AGENTS_END}\n\nbottom\n`
    const out = upsertAgentsBlock(before, block)
    expect(out).toContain('top')
    expect(out).toContain('bottom')
    expect(out).toContain('HELLO')
    expect(out).not.toContain('OLD')
  })
})

describe('source push', () => {
  function scaffold(): void {
    mkdirSync(join(dir, 'dist', 'client'), { recursive: true })
    mkdirSync(join(dir, 'src'), { recursive: true })
    mkdirSync(join(dir, 'node_modules', 'x'), { recursive: true })
    writeFileSync(join(dir, 'dist', 'index.js'), 'export default {}')
    writeFileSync(join(dir, 'dist', 'client', 'index.html'), '<html></html>')
    writeFileSync(join(dir, 'src', 'app.ts'), 'export const a = 1\n')
    writeFileSync(join(dir, 'src', 'big.log'), 'noise')
    writeFileSync(join(dir, 'node_modules', 'x', 'i.js'), '1')
    writeFileSync(join(dir, '.dev.vars'), 'MARCAPONY_API_KEY=mpk_secret\n')
    writeFileSync(join(dir, '.gitignore'), '*.log\n')
    writeFileSync(join(dir, 'package.json'), '{}')
    writeFileSync(
      join(dir, 'marcapony.json'),
      JSON.stringify({
        app: 'transfer-app',
        build: 'echo build',
        worker: 'dist/index.js',
        assets: 'dist/client',
      }),
    )
  }

  const GRANT = {
    repoName: 'app-1',
    remote: 'https://acc.artifacts.cloudflare.net/git/ns/app-1.git',
    branch: 'test',
    token: 'art_v1_abc?expires=1',
    expiresAt: null,
  }
  const live = (): Response =>
    jsonResponse(
      { data: { id: 'dep-1', status: 'live', hostname: 'a.example.com', error: null } },
      201,
    )
  const answering = (): Response => new Response('ok', { status: 200 })

  it('collects source honouring built-in excludes, build outputs and .gitignore', () => {
    scaffold()
    const files = collectSourceFiles(dir, V1)
    expect(files).toEqual(['.gitignore', 'marcapony.json', 'package.json', 'src/app.ts'])
  })

  it('stops at the file and size caps', () => {
    scaffold()
    writeFileSync(join(dir, 'huge.bin'), Buffer.alloc(MAX_SOURCE_BYTES + 1))
    expect(() => collectSourceFiles(dir, { ...V1, assets: undefined })).toThrow(SourceTooLargeError)
  })

  it('finds known key formats without returning the value', () => {
    scaffold()
    writeFileSync(join(dir, 'src', 'leak.ts'), 'const k = "mpk_abcdefghijklmnop1234"\n')
    const findings = scanForSecrets(dir, ['src/app.ts', 'src/leak.ts'])
    expect(findings).toEqual([
      {
        path: 'src/leak.ts',
        line: 1,
        ruleId: 'marcapony-key',
        rule: 'Marcapony API key',
        kind: 'provider',
        masked: 'mpk_…',
        allowed: false,
      },
    ])
    expect(JSON.stringify(findings)).not.toContain('abcdefghijklmnop1234')
  })

  it('pushes the source by default and reports the short commit', async () => {
    scaffold()
    const { fetch: fetchImpl, calls } = makeFetch([jsonResponse({ data: GRANT }, 201), live()])
    const logs: string[] = []
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      fetchImpl,
      runBuild: () => {},
      log: (m) => logs.push(m),
      pushSourceImpl: async () => '1234567abcdef'.padEnd(40, '0'),
    })
    expect(calls[0]?.url).toContain('/ext/v1/deployments/source-token')
    expect(calls).toHaveLength(2)
    expect(logs).toContain('Source saved: commit 1234567 (4 file(s))')
  })

  it('skips the push with --no-source and says so', async () => {
    scaffold()
    const { fetch: fetchImpl, calls } = makeFetch([live()])
    const logs: string[] = []
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      log: (m) => logs.push(m),
    })
    expect(calls).toHaveLength(1)
    expect(JSON.parse(String(calls[0]?.init.body))).not.toHaveProperty('source')
    expect(logs).toContain('Source not saved: turned off with --no-source')
  })

  it('skips the push when MARCAPONY_SOURCE_PUSH=0', async () => {
    scaffold()
    const { fetch: fetchImpl, calls } = makeFetch([live()])
    const logs: string[] = []
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: { MARCAPONY_SOURCE_PUSH: '0' },
      fetchImpl,
      runBuild: () => {},
      log: (m) => logs.push(m),
    })
    expect(calls).toHaveLength(1)
    expect(logs).toContain('Source not saved: turned off by MARCAPONY_SOURCE_PUSH')
  })

  it('passes --no-source from the command line to the deploy', async () => {
    scaffold()
    // The command line waits for the address to answer before printing it.
    const { fetch: fetchImpl, calls } = makeFetch([live()], { 'a.example.com/': answering })
    const realFetch = globalThis.fetch
    const log = console.log
    globalThis.fetch = fetchImpl
    console.log = (): void => {}
    try {
      expect(await main(['app', 'deploy', '--no-source', '--cwd', dir, '--cli-env', 'local'])).toBe(
        0,
      )
    } finally {
      globalThis.fetch = realFetch
      console.log = log
    }
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('http://localhost:4000/ext/v1/deployments')
  })

  it('defaults to the API the project was linked with; an explicit --cli-env wins', async () => {
    scaffold()
    mkdirSync(join(dir, '.marcapony'), { recursive: true })
    writeFileSync(join(dir, '.marcapony', 'cli.json'), '{"cliEnv":"local"}\n')
    const { fetch: fetchImpl, calls } = makeFetch([live(), live()], {
      'a.example.com/': answering,
    })
    const realFetch = globalThis.fetch
    const log = console.log
    const error = console.error
    const errors: string[] = []
    globalThis.fetch = fetchImpl
    console.log = (): void => {}
    console.error = (m: string): void => {
      errors.push(m)
    }
    try {
      expect(await main(['app', 'deploy', '--no-source', '--cwd', dir])).toBe(0)
      expect(
        await main(['app', 'deploy', '--no-source', '--cwd', dir, '--cli-env', 'staging']),
      ).toBe(0)
    } finally {
      globalThis.fetch = realFetch
      console.log = log
      console.error = error
    }
    expect(calls[0]?.url).toBe('http://localhost:4000/ext/v1/deployments')
    expect(calls[1]?.url).toBe('https://staging-api.marcapony.com/ext/v1/deployments')
    expect(errors.some((m) => m.includes('local API this project was linked with'))).toBe(true)
  })

  it('app link saves an explicit --cli-env in the project', () => {
    saveCliEnv(dir, 'staging')
    expect(readSavedCliEnv(dir)).toBe('staging')
    saveCliEnv(dir, 'nowhere')
    expect(readSavedCliEnv(dir)).toBe('staging')
    writeFileSync(join(dir, '.marcapony', 'cli.json'), '{"cliEnv":"https://evil.example"}')
    expect(readSavedCliEnv(dir)).toBeUndefined()
  })

  it('a folder linked with a pairing code keeps its API, and login never moves it', () => {
    writeFileSync(join(dir, 'marcapony.json'), '{"manifest":2}\n')
    writeFileSync(
      join(dir, '.env.local'),
      'MARCAPONY_API_KEY=mpk_test\nMARCAPONY_API_URL=https://staging-api.marcapony.com/ext/v1\n',
    )
    expect(readSavedCliEnv(dir)).toBe('staging')
    saveLoginCliEnv(dir, 'production')
    expect(existsSync(join(dir, '.marcapony', 'cli.json'))).toBe(false)
    expect(readSavedCliEnv(dir)).toBe('staging')
  })

  it('login keeps even a link to an API this CLI does not know', () => {
    writeFileSync(join(dir, 'marcapony.json'), '{"manifest":2}\n')
    writeFileSync(join(dir, '.env.local'), 'MARCAPONY_API_URL=https://elsewhere.example\n')
    saveLoginCliEnv(dir, 'staging')
    expect(existsSync(join(dir, '.marcapony', 'cli.json'))).toBe(false)
  })

  it('matches an API by origin', () => {
    expect(cliEnvOfApiRoot('https://staging-api.marcapony.com/')).toBe('staging')
    expect(cliEnvOfApiRoot('https://api.marcapony.com/ext/v1')).toBe('production')
    expect(cliEnvOfApiRoot('https://api.marcapony.com.evil.example')).toBeUndefined()
    expect(cliEnvOfApiRoot('not a url')).toBeUndefined()
  })

  it('a project linked with a login before cli.json existed keeps its API', () => {
    mkdirSync(join(dir, '.marcapony'), { recursive: true })
    writeFileSync(
      join(dir, '.marcapony', 'project.json'),
      JSON.stringify({
        apiRoot: 'https://staging-api.marcapony.com',
        accountId: 'acc-1',
        accountSlug: 'abc',
        appId: 'app-1',
        appSlug: 'kaynak',
        environment: 'test',
      }),
    )
    expect(readSavedCliEnv(dir)).toBe('staging')
  })

  it('login never moves a project linked elsewhere, and saves nothing outside a project', () => {
    const outside = mkdtempSync(join(tmpdir(), 'mp-outside-'))
    saveLoginCliEnv(outside, 'staging')
    expect(readSavedCliEnv(outside)).toBeUndefined()
    rmSync(outside, { recursive: true, force: true })
    saveCliEnv(dir, 'local')
    saveLoginCliEnv(dir, 'staging')
    expect(readSavedCliEnv(dir)).toBe('local')
  })

  it('pushes the source with the granted token', async () => {
    scaffold()
    const { fetch: fetchImpl, calls } = makeFetch([jsonResponse({ data: GRANT }, 201), live()])
    const pushed: Array<{ files: string[]; branch: string }> = []
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      fetchImpl,
      runBuild: () => {},
      log: () => {},
      pushSourceImpl: async (o) => {
        pushed.push({ files: o.files, branch: o.grant.branch })
        return 'oid'
      },
    })
    expect(calls[0]?.url).toContain('/ext/v1/deployments/source-token')
    expect(pushed).toEqual([
      { files: ['.gitignore', 'marcapony.json', 'package.json', 'src/app.ts'], branch: 'test' },
    ])
  })

  it('sends the pushed commit with the deployment', async () => {
    scaffold()
    const { fetch: fetchImpl, calls } = makeFetch([jsonResponse({ data: GRANT }, 201), live()])
    const commit = 'a'.repeat(40)
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      message: '  Add the booking form  ',
      fetchImpl,
      runBuild: () => {},
      log: () => {},
      pushSourceImpl: async () => commit,
    })
    const body = JSON.parse(String(calls[1]?.init.body)) as { source?: Record<string, unknown> }
    expect(body.source).toMatchObject({ commit, message: 'Add the booking form', fileCount: 4 })
    expect(body.source?.sizeBytes).toBeGreaterThan(0)
  })

  it('sends no source when the push fails or is turned off', async () => {
    scaffold()
    const failed = makeFetch([jsonResponse({ data: GRANT }, 201), live()])
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      fetchImpl: failed.fetch,
      runBuild: () => {},
      log: () => {},
      pushSourceImpl: async () => {
        throw new Error('rejected')
      },
    })
    expect(JSON.parse(String(failed.calls[1]?.init.body))).not.toHaveProperty('source')

    const disabled = makeFetch([live()])
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: { MARCAPONY_SOURCE_PUSH: '0' },
      fetchImpl: disabled.fetch,
      runBuild: () => {},
      log: () => {},
    })
    expect(JSON.parse(String(disabled.calls[0]?.init.body))).not.toHaveProperty('source')
  })

  it('never reads credential files, whatever the ignore rules say', () => {
    scaffold()
    for (const name of ['.dev.vars.production', '.npmrc', '.netrc', 'id_ed25519', 'cert.p12']) {
      writeFileSync(join(dir, name), 'secret')
    }
    const files = collectSourceFiles(dir, V1)
    expect(files).toEqual(['.gitignore', 'marcapony.json', 'package.json', 'src/app.ts'])
  })

  it('does not push, or even ask for a token, when no source file is left', async () => {
    scaffold()
    // An allowlist .gitignore: its negations are skipped, so `*` drops everything.
    writeFileSync(join(dir, '.gitignore'), '*\n!src/\n')
    const { fetch: fetchImpl, calls } = makeFetch([live()])
    const logs: string[] = []
    let pushed = false
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      fetchImpl,
      runBuild: () => {},
      log: (m) => logs.push(m),
      pushSourceImpl: async () => {
        pushed = true
        return 'oid'
      },
    })
    expect(pushed).toBe(false)
    expect(calls.some((c) => c.url.includes('source-token'))).toBe(false)
    expect(logs.some((l) => l.includes('no files left'))).toBe(true)
  })

  it('warns and still deploys when the push fails', async () => {
    scaffold()
    const { fetch: fetchImpl } = makeFetch([jsonResponse({ data: GRANT }, 201), live()])
    const logs: string[] = []
    const result = await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      fetchImpl,
      runBuild: () => {},
      log: (m) => logs.push(m),
      pushSourceImpl: async () => {
        throw new Error('network down')
      },
    })
    expect(result.status).toBe('live')
    expect(logs.some((m) => m.includes('Warning: source not saved (network down)'))).toBe(true)
  })

  it('skips the push quietly when the platform has source storage off', async () => {
    scaffold()
    const { fetch: fetchImpl } = makeFetch([
      jsonResponse({ error: { code: 'server_error' } }, 503),
      live(),
    ])
    let called = false
    const logs: string[] = []
    const result = await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      fetchImpl,
      runBuild: () => {},
      log: (m) => logs.push(m),
      pushSourceImpl: async () => {
        called = true
        return 'oid'
      },
    })
    expect(result.status).toBe('live')
    expect(called).toBe(false)
    expect(logs).toContain('Source not saved: this environment does not store source yet')
    expect(logs.some((m) => m.startsWith('Warning'))).toBe(false)
  })

  it('skips the push and warns when the secret scan finds a key', async () => {
    scaffold()
    writeFileSync(join(dir, 'src', 'leak.ts'), 'const k = "sk_live_abcdefghijklmnop1234"\n')
    const { fetch: fetchImpl, calls } = makeFetch([live()])
    const logs: string[] = []
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      fetchImpl,
      runBuild: () => {},
      log: (m) => logs.push(m),
    })
    expect(calls).toHaveLength(1)
    expect(logs.join('\n')).toContain('src/leak.ts:1  Stripe secret key  sk_l…')
    expect(logs.join('\n')).not.toContain('sk_live_abc')
    expect(logs.join('\n')).toContain('The deploy continues.')
  })

  it('pushes when the only match is allowed by a comment, and lists it', async () => {
    scaffold()
    writeFileSync(
      join(dir, 'src', 'fixture.ts'),
      '// marcapony-scan: allow\nconst token = "Kq8vZ2pL0xW7nB4tR9mY3cF6"\n',
    )
    const { fetch: fetchImpl } = makeFetch([jsonResponse({ data: GRANT }, 201), live()])
    const logs: string[] = []
    await runDeploy({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      fetchImpl,
      runBuild: () => {},
      log: (m) => logs.push(m),
      pushSourceImpl: async () => '1234567abcdef'.padEnd(40, '0'),
    })
    expect(logs.some((l) => l.startsWith('Secret scan: 1 match(es) allowed'))).toBe(true)
    expect(logs).toContain('  src/fixture.ts:2  High-entropy secret assignment  Kq8v…')
    expect(logs.some((l) => l.startsWith('Source saved'))).toBe(true)
  })

  it('configures origin before fetching the base, and fails closed when the fetch fails', async () => {
    scaffold()
    const git = (await import('isomorphic-git')).default
    const seen: Array<{ url: unknown; refspec: unknown }> = []
    let pushed = false
    await expect(
      pushSource({
        cwd: dir,
        files: ['package.json'],
        grant: GRANT,
        parent: 'a'.repeat(40),
        fetch: (async (o: { fs: never; gitdir: string }) => {
          seen.push({
            url: await git.getConfig({ fs: o.fs, gitdir: o.gitdir, path: 'remote.origin.url' }),
            refspec: await git.getConfig({
              fs: o.fs,
              gitdir: o.gitdir,
              path: 'remote.origin.fetch',
            }),
          })
          throw new Error('network down')
        }) as never,
        push: (async () => {
          pushed = true
          return { ok: true, error: null, refs: {} }
        }) as never,
      }),
    ).rejects.toThrow('network down')
    expect(seen).toEqual([{ url: GRANT.remote, refspec: '+refs/heads/*:refs/remotes/origin/*' }])
    expect(pushed).toBe(false)
  })

  it('turns a non-fast-forward rejection into "pull first"', async () => {
    scaffold()
    await expect(
      pushSource({
        cwd: dir,
        files: ['package.json'],
        grant: GRANT,
        parent: null,
        push: (async () => {
          throw Object.assign(new Error('rejected'), { code: 'PushRejectedError' })
        }) as never,
      }),
    ).rejects.toThrow('marcapony app pull')
  })

  it('commits locally in a temp gitdir and pushes the first commit of a branch', async () => {
    scaffold()
    const pushes: Array<Record<string, unknown>> = []
    const oid = await pushSource({
      cwd: dir,
      files: ['src/app.ts', 'package.json'],
      grant: GRANT,
      parent: null,
      message: 'first',
      fetch: (async () => {
        throw new Error('a first push never fetches')
      }) as never,
      push: (async (o: Record<string, unknown>) => {
        pushes.push(o)
        return { ok: true, error: null, refs: {} }
      }) as never,
    })
    expect(oid).toMatch(/^[0-9a-f]{40}$/)
    expect(pushes).toHaveLength(1)
    const auth = (pushes[0]!.onAuth as () => { username: string; password: string })()
    expect(auth).toEqual({ username: 'x', password: 'art_v1_abc' })
    expect(pushes[0]!.ref).toBe('test')
    expect(existsSync(join(dir, '.git'))).toBe(false)
  })
})
