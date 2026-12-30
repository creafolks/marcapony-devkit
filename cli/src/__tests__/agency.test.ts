import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  runAgencyClients,
  runAgencyClientsCreate,
  runAgencyLogin,
  runAgencyLogout,
} from '../agency'
import { clientKey, parseClientList } from '../agency-list'
import { AgencyLoginIndex } from '../agency-store'
import { EXIT } from '../api'
import type { SecretStore } from '../login-store'

const API = 'https://staging-api.marcapony.com'
const CREDENTIAL = `mpg_${'c'.repeat(43)}`
const AGENCY = { id: 'agency-1', name: 'Agency One' }
const USER = { id: 'user-1', email: 'dev@example.com' }

let dir: string
let index: AgencyLoginIndex
let secrets: Map<string, string>
let store: SecretStore
let lines: string[]
const log = (line: string) => void lines.push(line)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'marcapony-agency-'))
  index = new AgencyLoginIndex(dir)
  secrets = new Map()
  store = {
    kind: 'keychain',
    get: async (key) => secrets.get(key) ?? null,
    set: async (key, value) => void secrets.set(key, value),
    delete: async (key) => void secrets.delete(key),
  }
  lines = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const json = (body: unknown, status = 200) =>
  new Response(body === null ? null : JSON.stringify(body), { status })

type Handler = (body: Record<string, unknown> | null) => Response
function platform(routes: Record<string, Handler>) {
  const calls: Array<{ key: string; body: Record<string, unknown> | null; auth: string | null }> =
    []
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const key = `${init.method ?? 'GET'} ${url.replace(API, '')}`
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
    calls.push({ key, body, auth: new Headers(init.headers).get('Authorization') })
    const route = routes[key]
    if (!route) throw new Error(`unexpected request ${key}`)
    return route(body)
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

const base = (fetchImpl: typeof fetch) => ({
  cliEnv: 'staging',
  index,
  storeOf: async () => store,
  fetchImpl,
  log,
})

async function login(grant: Handler = () => json(granted)) {
  const { fetchImpl, calls } = platform({
    'POST /agency-cli/device-codes': () =>
      json({
        deviceCode: 'device',
        userCode: 'BCDF-GHJK',
        verificationUri: 'https://app.example.com/cli/agency',
        verificationUriComplete: 'https://app.example.com/cli/agency?code=BCDF-GHJK',
        interval: 1,
        expiresIn: 60,
      }),
    'POST /agency-cli/device-tokens': grant,
  })
  const opened: string[] = []
  const result = await runAgencyLogin({
    cliEnv: 'staging',
    cliVersion: '0.0.0',
    index,
    store,
    fetchImpl,
    log,
    sleep: async () => undefined,
    openUrl: (url) => void opened.push(url),
  })
  return { result, calls, opened }
}
const granted = {
  credential: CREDENTIAL,
  credentialId: 'cred-1',
  expiresAt: '2030-01-31T00:00:00.000Z',
  user: USER,
  agency: AGENCY,
}

describe('marcapony agency login and logout', () => {
  it('waits for the approval and keeps the credential in the keychain only', async () => {
    const answers = [
      json({ error: { code: 'authorization_pending', message: 'wait' } }, 400),
      json(granted),
    ]
    const { result, opened } = await login(() => answers.shift()!)
    expect(opened).toEqual(['https://app.example.com/cli/agency?code=BCDF-GHJK'])
    expect([...secrets.values()]).toEqual([CREDENTIAL])
    const stored = readFileSync(join(dir, 'agency-logins.json'), 'utf8')
    for (const text of [stored, lines.join('\n'), JSON.stringify(result)]) {
      expect(text).not.toContain(CREDENTIAL)
    }
  })

  it('stops when the login is refused', async () => {
    const refused = () => json({ error: { code: 'access_denied', message: 'no' } }, 400)
    await expect(login(refused)).rejects.toMatchObject({ exitCode: EXIT.refused })
    expect(secrets.size).toBe(0)
  })

  it('revokes the login, and forgets one the platform already ended', async () => {
    for (const answer of [
      () => json(null, 204),
      () => json({ error: { code: 'login_required', message: 'gone' } }, 401),
    ]) {
      await login()
      const { fetchImpl } = platform({ 'DELETE /ext/v1/agency-cli/credentials/current': answer })
      expect(await runAgencyLogout(base(fetchImpl))).toEqual({ agency: 'Agency One' })
      expect(secrets.size).toBe(0)
      expect(index.all()).toEqual([])
    }
  })

  it('ends the earlier login when the same agency logs in again', async () => {
    await login()
    const revoked: Array<string | null> = []
    const next = `mpg_${'d'.repeat(43)}`
    const fetchImpl = (async (url: string, init: RequestInit = {}) => {
      if (init.method === 'DELETE') {
        revoked.push(new Headers(init.headers).get('Authorization'))
        return json(null, 204)
      }
      return url.endsWith('/device-codes')
        ? json({
            deviceCode: 'device',
            userCode: 'BCDF-GHJK',
            verificationUri: 'https://app.example.com/cli/agency',
            verificationUriComplete: 'https://app.example.com/cli/agency?code=BCDF-GHJK',
            interval: 1,
            expiresIn: 60,
          })
        : json({ ...granted, credential: next })
    }) as unknown as typeof fetch
    await runAgencyLogin({
      cliEnv: 'staging',
      cliVersion: '0.0.0',
      noBrowser: true,
      index,
      store,
      fetchImpl,
      log,
      sleep: async () => undefined,
    })
    expect(revoked).toEqual([`Bearer ${CREDENTIAL}`])
    expect([...secrets.values()]).toEqual([next])

    // A login that moves to another storage leaves nothing behind in the first one.
    const file = new Map<string, string>()
    await runAgencyLogin({
      cliEnv: 'staging',
      cliVersion: '0.0.0',
      noBrowser: true,
      index,
      store: {
        kind: 'file',
        get: async (key) => file.get(key) ?? null,
        set: async (key, value) => void file.set(key, value),
        delete: async (key) => void file.delete(key),
      },
      storeOf: async () => store,
      fetchImpl,
      log,
      sleep: async () => undefined,
    })
    expect(secrets.size).toBe(0)
    expect([...file.values()]).toEqual([next])
  })

  it('keeps the login when the platform cannot be reached', async () => {
    await login()
    const { fetchImpl } = platform({
      'DELETE /ext/v1/agency-cli/credentials/current': () => json({}, 503),
    })
    await expect(runAgencyLogout(base(fetchImpl))).rejects.toThrow('503')
    expect(secrets.size).toBe(1)
  })

  it('does not use a login of another environment', async () => {
    await login()
    const { fetchImpl, calls } = platform({})
    const run = runAgencyClients({ ...base(fetchImpl), cliEnv: 'production' })
    await expect(run).rejects.toMatchObject({ exitCode: EXIT.loginRequired })
    expect(calls).toEqual([])
  })
})

describe('the list of clients', () => {
  it('reads commas or semicolons, quotes and a byte order mark', () => {
    const rows = parseClientList(
      '\uFEFFdomain;name;package;period;locales\r\nExample.com;"Bakery; ""One""";Premium;yearly;tr|en\r\n\r\n',
    )
    expect(rows).toEqual([
      {
        line: 2,
        domain: 'example.com',
        name: 'Bakery; "One"',
        package: 'Premium',
        period: 'yearly',
        locales: ['tr', 'en'],
      },
    ])
    expect(parseClientList('domain,name,locales\na.com,One Co,tr')[0]).toMatchObject({
      package: null,
      period: 'monthly',
    })
  })

  it('names every wrong line at once', () => {
    const list = [
      'domain,name,period,package,locales',
      'https://a.com,One Co,,,tr',
      'b.com,Two Co,weekly,Pro,tr',
      'b.com,Two Co,,,turkish',
      'c.com,No,monthly,,tr|tr',
    ].join('\n')
    let message = ''
    try {
      parseClientList(list)
    } catch (err) {
      message = (err as Error).message
    }
    for (const line of [2, 3, 4, 5]) expect(message).toContain(`Line ${line}:`)
    expect(message).toContain('already on line 3')
  })

  it.each([
    ['a missing column', 'domain,name\na.com,One Co', 'locales'],
    ['an unknown column', 'domain,name,locales,slug\na.com,One Co,tr,one', 'slug'],
    ['no rows', 'domain,name,locales\n', 'no rows'],
    ['an open quote', 'domain,name,locales\na.com,"One Co,tr', 'not closed'],
  ])('refuses %s', (_name, list, message) => {
    expect(() => parseClientList(list)).toThrow(message)
  })

  it('gives a domain the same key every time, and another one per agency', () => {
    const key = clientKey('agency-1', 'a.com')
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(clientKey('agency-1', 'a.com')).toBe(key)
    expect(clientKey('agency-2', 'a.com')).not.toBe(key)
  })
})

describe('marcapony agency clients create', () => {
  const HEADER = 'domain,name,package,period,locales'
  const LIST = `${HEADER}\na.com,One Co,Premium,yearly,tr\nb.com,Two Co,pro,,tr|en`
  const CREATE = 'POST /ext/v1/agency-cli/clients'
  const routes = (over: Record<string, Handler> = {}): Record<string, Handler> => ({
    'GET /ext/v1/agency-cli/me': () =>
      json({ user: USER, agency: AGENCY, canCreateClients: true, canChoosePackage: true }),
    'GET /ext/v1/agency-cli/packages': () =>
      json({
        preparationDays: 60,
        packages: [
          {
            slug: 'pro',
            name: 'Pro',
            currency: 'TRY',
            monthlyPriceMinor: 10000,
            yearlyPriceMinor: null,
          },
          {
            slug: 'premium',
            name: 'Premium',
            currency: 'TRY',
            monthlyPriceMinor: 20000,
            yearlyPriceMinor: 200000,
          },
        ],
      }),
    'GET /ext/v1/agency-cli/clients': () =>
      json({ clients: [{ clientId: 'acc-One Co', name: 'One Co', slug: 'one-co' }] }),
    [CREATE]: (body) =>
      json({ id: `acc-${body!.accountName}`, slug: 'slug', preparationEndsAt: null }, 201),
    ...over,
  })
  const run = async (list: string, over = {}, options = {}) => {
    await login()
    lines = []
    writeFileSync(join(dir, 'list.csv'), list)
    const { fetchImpl, calls } = platform(routes(over))
    const result = runAgencyClientsCreate({
      ...base(fetchImpl),
      cwd: dir,
      file: 'list.csv',
      yes: true,
      ...options,
    })
    return { result, writes: () => calls.filter((c) => c.key === CREATE), calls }
  }

  it('opens the rows in order and says which were there already', async () => {
    const { result, writes, calls } = await run(LIST)
    const { created } = await result
    expect(created.map((row) => [row.domain, row.existed])).toEqual([
      ['a.com', true],
      ['b.com', false],
    ])
    expect(writes().map((c) => c.body)).toEqual([
      {
        accountName: 'One Co',
        defaultLocale: 'tr',
        supportedLocales: ['tr'],
        idempotencyKey: clientKey('agency-1', 'a.com'),
        packageSlug: 'premium',
        billingInterval: 'yearly',
      },
      {
        accountName: 'Two Co',
        defaultLocale: 'tr',
        supportedLocales: ['tr', 'en'],
        idempotencyKey: clientKey('agency-1', 'b.com'),
        packageSlug: 'pro',
        billingInterval: 'monthly',
      },
    ])
    expect(calls.every((c) => c.auth === `Bearer ${CREDENTIAL}`)).toBe(true)
  })

  it('shows prices and opens nothing on a dry run or without a yes', async () => {
    const dry = await run(LIST, {}, { dryRun: true })
    expect((await dry.result).rows[0]).toMatchObject({ package: 'Premium', period: 'yearly' })
    expect(lines.join('\n')).toContain('2,000.00 / year')
    expect(dry.writes()).toEqual([])

    const unasked = await run(LIST, {}, { yes: false })
    await expect(unasked.result).rejects.toThrow('--yes')
    expect(unasked.writes()).toEqual([])
  })

  it.each([
    ['an unknown package', `${HEADER}\na.com,One Co,Premium,,tr\nb.com,Two Co,Gold,,tr`, 'Gold'],
    ['a period it is not sold for', `${HEADER}\na.com,One Co,pro,yearly,tr`, 'not sold yearly'],
  ])('opens nothing for %s', async (_name, list, message) => {
    const { result, writes } = await run(list)
    await expect(result).rejects.toThrow(message)
    expect(writes()).toEqual([])
  })

  it('refuses a list that is not UTF-8 before asking the platform anything', async () => {
    const file = join(dir, 'regional.csv')
    writeFileSync(file, Buffer.from(`${HEADER}\na.com,G\xf6zde,pro,,tr`, 'latin1'))
    const { fetchImpl, calls } = platform({})
    const result = runAgencyClientsCreate({ ...base(fetchImpl), cwd: dir, file, yes: true })
    await expect(result).rejects.toThrow('not UTF-8')
    expect(calls).toEqual([])
  })

  it('opens nothing when the agency may not choose packages', async () => {
    const me = () => json({ user: USER, agency: AGENCY, canCreateClients: true })
    const { result, writes } = await run(LIST, { 'GET /ext/v1/agency-cli/me': me })
    await expect(result).rejects.toMatchObject({ exitCode: EXIT.refused })
    expect(writes()).toEqual([])
  })

  it('stops at the first failure and says how to go on', async () => {
    const limited = () => json({ error: { code: 'rate_limited', message: 'Slow down' } }, 429)
    const { result, writes } = await run(LIST, { [CREATE]: limited })
    await expect(result).rejects.toThrow(/Stopped at a\.com[\s\S]*0 of 2 done/)
    expect(writes()).toHaveLength(1)
  })
})
