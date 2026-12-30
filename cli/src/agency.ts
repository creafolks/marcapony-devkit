import { readFileSync } from 'node:fs'
import { arch, hostname, platform } from 'node:os'
import { resolve } from 'node:path'
import {
  createAgencyClient,
  fetchAgencyClients,
  fetchAgencyMe,
  fetchAgencyPackages,
  pollAgencyDeviceToken,
  requestAgencyDeviceCode,
  revokeAgencyLogin,
  type AgencyClient,
  type AgencyPackage,
} from './agency-api.js'
import { clientKey, parseClientList, type ClientRow } from './agency-list.js'
import {
  AgencyLoginIndex,
  agencySecretKey,
  agencyStoreOf,
  type AgencyLoginRecord,
  type AgencyStoreOf,
} from './agency-store.js'
import { CliError, EXIT } from './api.js'
import { cliFetch } from './client-info.js'
import { resolveApiRoot } from './config.js'
import { configDir, fileStore, keychainStore, type SecretStore } from './login-store.js'
import { openInBrowser } from './login.js'

/** What every agency command takes; tests stand in for the network and the keychain. */
export interface AgencyOptions {
  cliEnv?: string
  /** The agency's name or id, when logged in to several. */
  agency?: string
  log?: (message: string) => void
  fetchImpl?: typeof fetch
  index?: AgencyLoginIndex
  storeOf?: AgencyStoreOf
}

export interface AgencyLogin {
  apiRoot: string
  credential: string
  record: AgencyLoginRecord
}

const nameOf = (agency: { id: string; name: string | null }) => agency.name ?? agency.id

function loginRequired(): CliError {
  return new CliError('Not logged in as an agency. Run `marcapony agency login`.', {
    code: 'login_required',
  })
}

/** The one agency login of this API, or the one `--agency` names. */
export async function loadAgencyLogin(options: AgencyOptions = {}): Promise<AgencyLogin> {
  const apiRoot = resolveApiRoot(options.cliEnv)
  const records = (options.index ?? new AgencyLoginIndex()).forApi(apiRoot)
  const wanted = options.agency
  const matches = wanted
    ? records.filter((r) => r.agencyId === wanted || r.agencyName === wanted)
    : records
  if (matches.length === 0) throw loginRequired()
  if (matches.length > 1) {
    const list = matches.map((r) => `  ${r.agencyName ?? ''} (${r.agencyId})`).join('\n')
    throw new CliError(`Logged in to several agencies. Name one with --agency:\n${list}`, {
      exitCode: EXIT.failed,
    })
  }
  const record = matches[0]!
  const store = await (options.storeOf ?? agencyStoreOf)(record)
  const credential = await store?.get(agencySecretKey(record))
  if (!credential) throw loginRequired()
  return { apiRoot, credential, record }
}

export interface AgencyLoginOptions extends Omit<AgencyOptions, 'agency'> {
  insecureFile?: boolean
  noBrowser?: boolean
  interactive?: boolean
  cliVersion: string
  sleep?: (ms: number) => Promise<void>
  store?: SecretStore | null
  openUrl?: (url: string) => void
}

/**
 * `marcapony agency login`: the device flow of an agency member. The person
 * approves in the dashboard and picks the agency there. The credential goes
 * to the keychain and is never printed.
 */
export async function runAgencyLogin(options: AgencyLoginOptions) {
  const log = options.log ?? console.log
  const fetchImpl = options.fetchImpl ?? cliFetch
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const apiRoot = resolveApiRoot(options.cliEnv)

  const store =
    options.store !== undefined
      ? options.store
      : options.insecureFile
        ? fileStore(configDir())
        : await keychainStore()
  if (!store) {
    throw new CliError(
      'No keychain is available on this machine. To keep the login in a file only you can read, run `marcapony agency login --insecure-file`.',
      { exitCode: EXIT.failed },
    )
  }

  const code = await requestAgencyDeviceCode(
    apiRoot,
    {
      clientName: 'marcapony CLI',
      hostname: hostname().slice(0, 128) || undefined,
      os: `${platform()} ${arch()}`,
      cliVersion: options.cliVersion,
    },
    fetchImpl,
  )
  log(`Your code: ${code.userCode}`)
  log(`Approve it at ${code.verificationUri} and pick the agency.`)
  if (!options.noBrowser && options.interactive !== false) {
    ;(options.openUrl ?? openInBrowser)(code.verificationUriComplete)
  }

  let interval = Math.max(code.interval, 1) * 1000
  const deadline = Date.now() + code.expiresIn * 1000
  while (Date.now() < deadline) {
    await sleep(interval)
    const result = await pollAgencyDeviceToken(apiRoot, code.deviceCode, fetchImpl)
    if (result.status === 'pending') continue
    if (result.status === 'slow_down') {
      interval += 5000
      continue
    }
    if (result.status === 'denied') {
      throw new CliError('The login was refused in the dashboard.', { exitCode: EXIT.refused })
    }
    if (result.status === 'expired') break

    const { grant } = result
    const record: AgencyLoginRecord = {
      apiRoot,
      agencyId: grant.agency.id,
      agencyName: grant.agency.name,
      userEmail: grant.user.email,
      credentialId: grant.credentialId,
      expiresAt: grant.expiresAt,
      storage: store.kind,
    }
    const index = options.index ?? new AgencyLoginIndex()
    const key = agencySecretKey(record)
    const previous = index.all().find((item) => agencySecretKey(item) === key)
    const previousStore =
      previous && previous.storage !== store.kind
        ? await (options.storeOf ?? agencyStoreOf)(previous)
        : store
    const replaced = previous ? await previousStore?.get(key) : null
    await store.set(key, grant.credential)
    index.save(record)
    if (previousStore !== store) await previousStore?.delete(key)
    if (replaced) {
      // Nothing on this machine can use the old login any more, so it ends here too.
      await revokeAgencyLogin(apiRoot, replaced, fetchImpl).catch((err) => {
        if (err instanceof CliError && err.code === 'login_required') return
        log('The earlier login could not be revoked; it can be revoked in the dashboard.')
      })
    }
    log(
      `Logged in as ${grant.user.email ?? grant.user.id} for the agency ${nameOf(grant.agency)}, until ${grant.expiresAt.slice(0, 10)}.`,
    )
    return {
      apiRoot,
      user: grant.user,
      agency: grant.agency,
      expiresAt: grant.expiresAt,
      storage: store.kind,
    }
  }
  throw new CliError(
    'The code expired before it was approved. Run `marcapony agency login` again.',
    { exitCode: EXIT.failed },
  )
}

/** `marcapony agency logout`: revokes the login on the platform, then forgets it here. */
export async function runAgencyLogout(options: AgencyOptions = {}): Promise<{ agency: string }> {
  const login = await loadAgencyLogin(options)
  try {
    await revokeAgencyLogin(login.apiRoot, login.credential, options.fetchImpl)
  } catch (err) {
    // Already revoked or expired: removing it here is all that is left.
    if (!(err instanceof CliError && err.code === 'login_required')) throw err
  }
  const store = await (options.storeOf ?? agencyStoreOf)(login.record)
  await store?.delete(agencySecretKey(login.record))
  ;(options.index ?? new AgencyLoginIndex()).remove(login.record)
  const agency = login.record.agencyName ?? login.record.agencyId
  ;(options.log ?? console.log)(`Logged out of the agency ${agency}.`)
  return { agency }
}

/** `marcapony agency clients`: the clients this person reaches in the agency. */
export async function runAgencyClients(
  options: AgencyOptions = {},
): Promise<{ agency: string; clients: AgencyClient[] }> {
  const log = options.log ?? console.log
  const { apiRoot, credential, record } = await loadAgencyLogin(options)
  const clients = await fetchAgencyClients(apiRoot, credential, options.fetchImpl)
  const agency = record.agencyName ?? record.agencyId
  log(`${agency} (${new URL(apiRoot).host}): ${clients.length} clients`)
  for (const client of clients) {
    log(`  ${client.slug}  ${client.name}${client.plan ? `  ${client.plan.name}` : ''}`)
  }
  return { agency, clients }
}

export interface CreatedRow {
  domain: string
  name: string
  accountId: string
  slug: string
  /** The account was already there: an earlier run opened it. */
  existed: boolean
  package: string | null
  /** The end of the time with nothing to pay; null when this run did not start it. */
  preparationEndsAt: string | null
}

export interface CreateClientsOptions extends AgencyOptions {
  cwd: string
  file?: string
  dryRun?: boolean
  yes?: boolean
  confirm?: (question: string) => Promise<boolean>
}

export interface CreateClientsResult {
  agency: string
  api: string
  dryRun: boolean
  rows: Array<{
    domain: string
    name: string
    package: string | null
    period: string
    price: string | null
    locales: string[]
  }>
  created: CreatedRow[]
}

const money = (minor: number, currency: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(minor / 100)

/** The package a row names, by slug or by name, sold for the row's period. */
function resolvePackages(
  rows: ClientRow[],
  packages: AgencyPackage[],
): Map<ClientRow, AgencyPackage> {
  const same = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' }) === 0
  const found = new Map<ClientRow, AgencyPackage>()
  const problems: string[] = []
  for (const row of rows) {
    const wanted = row.package
    if (!wanted) continue
    const bySlug = packages.filter((pkg) => same(pkg.slug, wanted))
    const matches = bySlug.length > 0 ? bySlug : packages.filter((pkg) => same(pkg.name, wanted))
    const pkg = matches[0]
    if (matches.length > 1) {
      problems.push(`  Line ${row.line}: several packages are called "${wanted}", write the slug`)
    } else if (!pkg) problems.push(`  Line ${row.line}: there is no package "${wanted}"`)
    else if (row.period === 'yearly' && pkg.yearlyPriceMinor === null) {
      problems.push(`  Line ${row.line}: ${pkg.name} is not sold yearly`)
    } else found.set(row, pkg)
  }
  if (problems.length > 0) {
    const names = packages.map((pkg) => `${pkg.name} (${pkg.slug})`).join(', ')
    throw new CliError(
      ['No client was opened:', ...problems, `Packages: ${names || 'none'}`].join('\n'),
      { exitCode: EXIT.failed },
    )
  }
  return found
}

/**
 * `marcapony agency clients create --file list.csv`: opens the accounts of a
 * list, one after the other. Everything that can be checked is checked before
 * the first one. A repeated run gets the accounts the earlier one opened, so
 * a run that stopped half way is simply started again.
 */
export async function runAgencyClientsCreate(
  options: CreateClientsOptions,
): Promise<CreateClientsResult> {
  const log = options.log ?? console.log
  if (!options.file) {
    throw new CliError('Usage: marcapony agency clients create --file <list.csv> [--dry-run]', {
      exitCode: EXIT.failed,
    })
  }
  let bytes: Buffer
  try {
    bytes = readFileSync(resolve(options.cwd, options.file))
  } catch {
    throw new CliError(`Cannot read ${options.file}`, { exitCode: EXIT.failed })
  }
  let source: string
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    // Spreadsheets often save in a regional encoding, which would open clients under broken names.
    throw new CliError(`${options.file} is not UTF-8. Save it as "CSV UTF-8" and run this again.`, {
      exitCode: EXIT.failed,
    })
  }
  const rows = parseClientList(source)

  const { apiRoot, credential } = await loadAgencyLogin(options)
  const me = await fetchAgencyMe(apiRoot, credential, options.fetchImpl)
  if (!me.canCreateClients) {
    throw new CliError(`You may not open clients for the agency ${nameOf(me.agency)}.`, {
      exitCode: EXIT.refused,
    })
  }
  const wantsPackage = rows.some((row) => row.package)
  if (wantsPackage && !me.canChoosePackage) {
    throw new CliError(
      `Opening clients on a package is not enabled for the agency ${nameOf(me.agency)}. Ask Marcapony to enable it, or remove the package column.`,
      { exitCode: EXIT.refused },
    )
  }
  const sold = wantsPackage
    ? await fetchAgencyPackages(apiRoot, credential, options.fetchImpl)
    : { preparationDays: 0, packages: [] }
  const packages = resolvePackages(rows, sold.packages)
  const before = await fetchAgencyClients(apiRoot, credential, options.fetchImpl)
  const known = new Set(before.map((client) => client.clientId))

  const plan = rows.map((row) => {
    const pkg = packages.get(row)
    const minor = row.period === 'yearly' ? pkg?.yearlyPriceMinor : pkg?.monthlyPriceMinor
    const each = row.period === 'yearly' ? 'year' : 'month'
    return {
      domain: row.domain,
      name: row.name,
      package: pkg?.name ?? null,
      period: row.period,
      price: pkg && minor ? `${money(minor, pkg.currency)} / ${each}` : null,
      locales: row.locales,
    }
  })
  const agency = nameOf(me.agency)
  const api = new URL(apiRoot).host
  log(`Agency: ${agency} (${api}), as ${me.user.email ?? me.user.id}`)
  for (const row of plan) {
    const pkg = row.package ? `${row.package}, ${row.price}` : 'free package'
    log(`  ${row.domain}  ${row.name}  ${pkg}  ${row.locales.join('|')}`)
  }
  if (packages.size > 0) {
    log(`Nothing is charged for a new client's first ${sold.preparationDays} days.`)
  }
  const result: CreateClientsResult = {
    agency,
    api,
    dryRun: options.dryRun === true,
    rows: plan,
    created: [],
  }
  if (options.dryRun) {
    log('Dry run: no client was opened.')
    return result
  }
  if (!options.yes) {
    const question = `Open these ${rows.length} clients for ${agency}?`
    if (!options.confirm || !(await options.confirm(question))) {
      throw new CliError('No client was opened. Pass --yes to run without a question.', {
        exitCode: EXIT.refused,
      })
    }
  }

  for (const row of rows) {
    const pkg = packages.get(row)
    try {
      const account = await createAgencyClient(
        apiRoot,
        credential,
        {
          accountName: row.name,
          defaultLocale: row.locales[0]!,
          supportedLocales: row.locales,
          idempotencyKey: clientKey(me.agency.id, row.domain),
          ...(pkg ? { packageSlug: pkg.slug, billingInterval: row.period } : {}),
        },
        options.fetchImpl,
      )
      const existed = known.has(account.id)
      result.created.push({
        domain: row.domain,
        name: row.name,
        accountId: account.id,
        slug: account.slug,
        existed,
        package: pkg?.name ?? null,
        preparationEndsAt: account.preparationEndsAt ?? null,
      })
      log(`${row.domain}: ${existed ? 'already open' : 'opened'} (${account.slug})`)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      const stopped = new CliError(
        `Stopped at ${row.domain} (line ${row.line}): ${reason}\n${result.created.length} of ${rows.length} done. Run the same command again to go on; nothing is opened twice.`,
        err instanceof CliError
          ? { code: err.code, status: err.status, exitCode: err.exitCode }
          : { exitCode: EXIT.failed },
      )
      throw stopped
    }
  }
  const opened = result.created.filter((row) => !row.existed).length
  log(`${opened} opened, ${result.created.length - opened} already open.`)
  return result
}

/** The address one client's own API calls go to with an agency login. */
export function agencyClientApiRoot(apiRoot: string, accountId: string): string {
  return `${apiRoot}/ext/v1/agency-cli/clients/${encodeURIComponent(accountId)}/api`
}
