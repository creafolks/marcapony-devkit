import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import { collectAssets } from './assets.js'
import {
  CliError,
  EXIT,
  closeSourceGrant,
  createDeployment,
  describeMovedBy,
  fetchDeployment,
  fetchKeyInfo,
  fetchSourceGrant,
  fetchSourceHead,
  validateDeployment,
  type DeploymentRequest,
  type DeploymentSource,
  type DeployNotice,
  type DeploymentView,
  type LibraryItemsReservation,
  type SourceHead,
} from './api.js'
import {
  collectionPlacementProblem,
  collectionProblems,
  inlineSharedProblem,
} from './collections.js'
import { signInProblems, signInWarnings } from './sign-in.js'
import { bundleProblems } from './bundle.js'
import {
  LIBRARY_DIR,
  collectLibraryFiles,
  libraryItemProblems,
  sortLibraryFiles,
  type LibraryFilePayload,
} from './library.js'
import { browserFeaturesProblems } from './browser-features.js'
import { dashboardProblems } from './dashboard.js'
import { notificationsProblems } from './notifications.js'
import { eventActionProblems } from './events-actions.js'
import { settingsProblems } from './settings.js'
import {
  CONFIG_FILE,
  appRenamedLine,
  isManifestV2,
  publicDirOf,
  readConfig,
  resolveApiRoot,
  serverPathOf,
  writeConfig,
  type MarcaponyConfig,
} from './config.js'
import { resolveDeployKey } from './credentials.js'
import { localGitHead, readBase, writeBase } from './lock.js'
import { CONFLICT_MARKER } from './merge.js'
import {
  SourcePushRejectedError,
  blockingFindings,
  collectSourceFiles,
  formatFinding,
  pushSource,
  scanForSecrets,
  type PushSourceOptions,
} from './source.js'
import { formatSourceUsage, isOverSourceLimit } from './usage.js'
import { PRODUCTION_HELD_NOTICE, apiScopesProblem, deployRequestsLines } from './requests.js'
import { cliFetch, projectSdkVersion } from './client-info.js'
import { noteServerCliNotice } from './update-check.js'

export interface DeployOptions {
  cwd: string
  /** Hidden team override: local | staging | production (defaults to production). */
  cliEnv?: string
  env: NodeJS.ProcessEnv
  fetchImpl?: typeof fetch
  /** Injected in tests so no real build runs. */
  runBuild?: (command: string, cwd: string) => void
  sleep?: (ms: number) => Promise<void>
  log?: (message: string) => void
  /** Version message stored with the source commit. */
  message?: string
  /** Injected in tests so no real git push happens. */
  pushSourceImpl?: (options: PushSourceOptions) => Promise<string>
  /** False when the user passed --no-source. Source push is on by default. */
  source?: boolean
  /** Replace commits on the branch that this project has not pulled. */
  force?: boolean
  /** Use the one-time direct deploy allowed in the dashboard (release-only production). */
  direct?: boolean
  /** Warn when the app key expires within 14 days (one extra request after the deploy). */
  checkKeyExpiry?: boolean
  /** Injected in tests. */
  now?: () => Date
  /**
   * Wait for a new address to answer before printing it (the command line
   * turns this on). Requests go through `fetchImpl` when given.
   */
  waitForAddress?: boolean
}

/** What a deploy did, for `--json`. */
export interface DeployResult {
  deployment: DeploymentView
  source: DeploymentSource | null
  base: string | null
  forced: boolean
  /** Newer CLI or SDK versions the platform pointed out; empty when there are none. */
  notices: DeployNotice[]
}

/**
 * Source push is on by default. `--no-source` turns it off for one run and
 * MARCAPONY_SOURCE_PUSH=0 turns it off everywhere. Returns the reason when off.
 */
function sourcePushDisabledReason(options: DeployOptions): string | null {
  if (options.source === false) return 'turned off with --no-source'
  const value = options.env.MARCAPONY_SOURCE_PUSH?.trim().toLowerCase()
  if (value === '0' || value === 'false' || value === 'off') {
    return 'turned off by MARCAPONY_SOURCE_PUSH'
  }
  return null
}

function shortCommit(commit: string): string {
  return commit.slice(0, 7)
}

const POLL_INTERVAL_MS = 2000
const POLL_ATTEMPTS = 60

/** A new address can take a minute to answer: DNS and the route have to take effect. */
const ADDRESS_WAIT_INTERVAL_MS = 2000
const ADDRESS_WAIT_ATTEMPTS = 30
const ADDRESS_WAIT_BUDGET_MS = 60_000
const ADDRESS_PROBE_TIMEOUT_MS = 5000

export const TEST_MODE_NOTICE =
  'Test mode is on: requests are marked as tests. Turn it off on the app page in the panel when you go live.'

function defaultRunBuild(command: string, cwd: string): void {
  execSync(command, { cwd, stdio: 'inherit' })
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * `marcapony app deploy`, in this order: validate with the
 * server, check the branch head against this project's base, build, push a
 * commit whose parent is the base, deploy, and save the new base in
 * `marcapony.lock`. The environment is derived from the key, so there is no
 * --env flag. wrangler and the project's own git repo are never involved.
 */
export async function runDeploy(options: DeployOptions): Promise<DeploymentView> {
  return (await runDeployDetailed(options)).deployment
}

export async function runDeployDetailed(options: DeployOptions): Promise<DeployResult> {
  const log = options.log ?? console.log
  const fetchImpl = options.fetchImpl ?? cliFetch
  const config = readConfig(options.cwd)
  if (!config) {
    throw new CliError('No marcapony.json found. Run `marcapony app link` first.', {
      exitCode: EXIT.notLinked,
    })
  }

  refuseInvalidCollections(config)
  refuseInvalidSignIn(config)
  for (const warning of signInWarnings(config)) log(`Warning: ${warning}`)
  refuseInvalidDashboard(config)
  refuseInvalidEventsAndActions(config)
  refuseInvalidBundle(config)
  refuseInvalidLibraryItems(config)
  refuseInvalidSettings(config)
  refuseInvalidReservationInvites(config)
  refuseInvalidBrowserFeatures(config)
  refuseInvalidNotifications(config)
  const scopesProblem = apiScopesProblem(config)
  if (scopesProblem) {
    throw new CliError(`${CONFIG_FILE} has a problem: ${scopesProblem}`, {
      code: 'validation_failed',
    })
  }

  const apiRoot = resolveApiRoot(options.cliEnv)
  const apiKey = await resolveDeployKey({ cwd: options.cwd, env: options.env, apiRoot, fetchImpl })
  if (!apiKey) {
    throw new CliError(
      'No MARCAPONY_API_KEY found in the environment or .env.local, and no login. Run `marcapony app link` first.',
      { exitCode: EXIT.notLinked },
    )
  }
  const force = options.force === true
  const direct = options.direct === true

  const disabledReason = sourcePushDisabledReason(options)
  const sourceFiles = disabledReason ? null : safeCollect(options.cwd, config, log)
  if (sourceFiles) refuseConflictMarkers(options.cwd, sourceFiles)

  // 1-2. The server's view of the branch, and the check against our base.
  const head = await fetchSourceHead(apiRoot, apiKey, fetchImpl)
  const sync = head?.enabled && head.environmentId ? head : null
  const base = sync ? resolveBase(options.cwd, sync, force) : undefined
  const declarations = declarationsOf(config)
  await withReleaseHint(direct, () =>
    validateDeployment(
      apiRoot,
      apiKey,
      {
        ...(isManifestV2(config) ? { manifest: manifestOf(config) } : declarations),
        withSource: !!sourceFiles && sourceFiles.length > 0,
        ...(base !== undefined ? { baseSourceRef: base } : {}),
        ...(force ? { force: true } : {}),
        ...(direct ? { direct: true } : {}),
      },
      fetchImpl,
    ),
  )

  // The repo was over its limit when last measured: deploys with source are
  // refused until it is back under, so say it before the build.
  if (sourceFiles && isOverSourceLimit(sync?.sourceUsage)) {
    log(
      `Warning: ${formatSourceUsage(sync!.sourceUsage!)}. Deploys that save source are refused until large files are removed; push a version without them, or deploy with --no-source.`,
    )
  }

  // The packaged library components are source, not build output: read and
  // checked before the build, so a missing file costs no build.
  const libraryFiles = readLibraryFiles(options.cwd, config)

  // 3. The build. No credential of ours exists in the process yet.
  log(`Building: ${config.build}`)
  ;(options.runBuild ?? defaultRunBuild)(config.build, options.cwd)

  const serverPath = serverPathOf(config)
  const workerPath = join(options.cwd, serverPath)
  if (!existsSync(workerPath)) {
    const field = isManifestV2(config) ? 'server' : 'worker'
    throw new Error(
      `Server module not found at ${serverPath}. Check the "${field}" path in marcapony.json.`,
    )
  }
  const workerBytes = readFileSync(workerPath)
  const worker = workerBytes.toString('base64')

  let assets: ReturnType<typeof collectAssets> | undefined
  const publicDir = publicDirOf(config, options.cwd)
  if (publicDir) {
    const assetsPath = join(options.cwd, publicDir)
    if (!existsSync(assetsPath) || !statSync(assetsPath).isDirectory()) {
      const field = isManifestV2(config) ? 'public.dir' : 'assets'
      throw new Error(
        `Public files not found at ${publicDir}. Check the "${field}" path in marcapony.json.`,
      )
    }
    assets = collectAssets(
      assetsPath,
      isManifestV2(config) ? (config.public?.ignore ?? []) : undefined,
      packagesLibrary(config) ? libraryExclusion(options.cwd, assetsPath) : [],
    )
    log(`Uploading the server + ${assets.length} public file(s)`)
  } else {
    log('Uploading the server')
  }

  // 4. Push on top of the base (on top of the head with --force). An empty
  // list would commit an empty tree and wipe the stored source.
  const parent = sync ? (force ? sync.head : (base ?? null)) : undefined
  let source: DeploymentSource | null = null
  if (sourceFiles && sourceFiles.length > 0) {
    source = await trySourcePush({
      options,
      apiRoot,
      apiKey,
      files: sourceFiles,
      parent,
      log,
      bundleHash: bundleHashOf(workerBytes, assets ?? [], libraryFiles),
    })
  } else if (sourceFiles) {
    log('Source not saved: no files left after the ignore rules')
  } else if (disabledReason) {
    log(`Source not saved: ${disabledReason}`)
  }

  // The pushed commit is the branch head now, whatever the deploy does next:
  // record it at once, or a failed deploy would leave the lock behind the
  // branch and the next deploy would stop on this project's own commit.
  if (source && sync?.environmentId) writeBase(options.cwd, sync.environmentId, source.commit)

  // 5. Deploy. The server checks the claim again, for every CLI version.
  let deployment: DeploymentView
  try {
    deployment = await createDeployment(
      apiRoot,
      apiKey,
      {
        worker: { main: 'index.js', content: worker, encoding: 'base64' },
        ...(assets ? { assets } : {}),
        ...(libraryFiles.length > 0 ? { libraryFiles } : {}),
        ...runtimeFieldsOf(config),
        ...(source ? { source } : {}),
        ...(base !== undefined ? { baseSourceRef: base } : {}),
        ...(force ? { force: true } : {}),
        ...(direct ? { direct: true } : {}),
      },
      fetchImpl,
      options.sleep,
      { sdkVersion: projectSdkVersion(options.cwd) },
    )
  } catch (err) {
    if (err instanceof CliError && err.code === 'release_only') throw releaseOnlyError(err, direct)
    if (err instanceof CliError && err.code === 'source_quota_exceeded') {
      throw new CliError(
        `${err.message}. The app's Code tab in the dashboard shows the repo's size.`,
        { code: err.code, status: err.status },
      )
    }
    throw err
  }

  // 6. The new base: the pushed commit, or the head we deployed on top of.
  if (sync?.environmentId) {
    const newBase = source?.commit ?? (force ? sync.head : (base ?? null))
    writeBase(options.cwd, sync.environmentId, newBase)
  }

  // A poll answers with the deployment alone; what the deploy said comes from its own answer.
  const warnings = deployment.warnings ?? []
  const notices = deployment.notices ?? []
  const answeredRequests = deployment.requests
  const answeredHeld = deployment.productionHeld === true
  const answeredLibrary = deployment.libraryItems
  if (notices.some((notice) => notice.kind === 'cli_update')) noteServerCliNotice()

  const sleep = options.sleep ?? defaultSleep
  for (let i = 0; deployment.status === 'uploading' && i < POLL_ATTEMPTS; i++) {
    await sleep(POLL_INTERVAL_MS)
    deployment = await fetchDeployment(apiRoot, apiKey, deployment.id, fetchImpl)
  }

  for (const warning of warnings) log(`Warning: ${warning}`)

  if (deployment.status === 'failed') {
    throw new Error(`Deploy failed: ${deployment.error ?? 'unknown error'}`)
  }
  if (deployment.status === 'uploading') {
    throw new Error(
      `Deploy did not finish in time. Check status later: deployment ${deployment.id}`,
    )
  }

  // After an address change the app's slug is no longer the one the manifest
  // names; the next link would rewrite it anyway.
  if (deployment.appSlug && deployment.appSlug !== config.app) {
    // The deploy has succeeded; a manifest that cannot be written must not undo that.
    try {
      writeConfig(options.cwd, { ...config, app: deployment.appSlug })
      log(appRenamedLine(config.app, deployment.appSlug))
    } catch (err) {
      log(
        `Warning: the app is now named "${deployment.appSlug}" but ${CONFIG_FILE} could not be updated (${err instanceof Error ? err.message : 'write failed'}). Set "app" to "${deployment.appSlug}" yourself.`,
      )
    }
  }

  const address = liveAddress(deployment)
  const held = deployment.productionHeld === true || answeredHeld
  if (address && held) {
    log(`Preview: ${address.url}`)
    log(PRODUCTION_HELD_NOTICE)
  } else if (address) {
    const answering =
      address.local ||
      !options.waitForAddress ||
      (await waitForAddress(address.probe, options.fetchImpl ?? globalThis.fetch, sleep))
    log(
      answering
        ? `Live: ${address.url}`
        : `Deployed. The address ${address.url} may take a few minutes to start answering.`,
    )
  } else if (held) {
    log(`Deployed (deployment ${deployment.id})`)
    log(PRODUCTION_HELD_NOTICE)
  } else {
    log(`Live (deployment ${deployment.id})`)
  }
  if (deployment.testMode === true) log(TEST_MODE_NOTICE)
  for (const line of deployRequestsLines(deployment.requests ?? answeredRequests)) log(line)
  for (const line of libraryItemsLines(deployment.libraryItems ?? answeredLibrary)) log(line)
  if (options.checkKeyExpiry) {
    await warnIfKeyExpiring(apiRoot, apiKey, fetchImpl, log, options.now?.() ?? new Date())
  }
  const requests = deployment.requests ?? answeredRequests
  return {
    deployment: {
      ...deployment,
      warnings,
      notices,
      ...(requests ? { requests } : {}),
      ...(held ? { productionHeld: true } : {}),
    },
    source,
    base: base ?? null,
    forced: force,
    notices,
  }
}

/**
 * The address to print and wait for: the platform's `url` when it sends one,
 * else built from `hostname`. Local dev is served over plain http (wrangler dev
 * has no TLS); a platform-issued hostname is always https. localhost and
 * 127.0.0.1 are matched as the actual host (minus any port), not as a substring
 * of a real hostname.
 */
function liveAddress(
  deployment: DeploymentView,
): { url: string; probe: string; local: boolean } | null {
  const isLocal = (host: string) =>
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host === '::1'
  let url: string | null = null
  let host = ''
  if (deployment.url) {
    try {
      host = new URL(deployment.url).hostname
      url = deployment.url
    } catch {
      url = null
    }
  }
  if (!url && deployment.hostname) {
    host = deployment.hostname.replace(/:\d+$/, '')
    url = `${isLocal(host) ? 'http' : 'https'}://${deployment.hostname}`
  }
  if (!url) return null
  return { url, probe: url.endsWith('/') ? url : `${url}/`, local: isLocal(host) }
}

/**
 * Polls the address until it answers, for about a minute. Any HTTP answer
 * counts except the platform's own "no site at this address" page and
 * Cloudflare's error for a hostname not routed yet; a DNS or connection
 * failure does not count either. For an address under a path, the platform's
 * own "no app here" answer does not count (see addressAnswers). False when it
 * never answered.
 */
export async function waitForAddress(
  url: string,
  fetchImpl: typeof fetch,
  sleep: (ms: number) => Promise<void>,
  now: () => number = Date.now,
): Promise<boolean> {
  const deadline = now() + ADDRESS_WAIT_BUDGET_MS
  for (let i = 0; i < ADDRESS_WAIT_ATTEMPTS; i++) {
    if (i > 0) {
      if (now() >= deadline) return false
      await sleep(ADDRESS_WAIT_INTERVAL_MS)
    }
    if (await addressAnswers(url, fetchImpl)) return true
  }
  return false
}

async function addressAnswers(url: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const response = await fetchImpl(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(ADDRESS_PROBE_TIMEOUT_MS),
    })
    await response.body?.cancel().catch(() => undefined)
    // An address under a path (an app mounted under the site) is served by the
    // site's own host, which already answers before the app's mapping has
    // propagated. The platform marks that "no app here" answer with this
    // header; anything else, a redirect or a 404 of the app's own included, is
    // the app answering.
    if (response.headers.get('x-marcapony-app') === 'not-found') return false
    // The platform answers an address it does not know yet with its own 404
    // page, marked with this header, until the new mapping has propagated.
    if (response.headers.get('x-marcapony-site')) return false
    // Cloudflare's answer for a hostname whose DNS or route is not in place.
    return response.status !== 530
  } catch {
    return false
  }
}

/**
 * A production that goes live through releases refuses a plain deploy with
 * 409 `release_only`. The platform's message says what to do in the
 * dashboard; this adds the terminal side.
 */
function releaseOnlyError(err: CliError, direct: boolean): CliError {
  const hint = direct
    ? 'Allow a one-time direct deploy on the app page in the dashboard (it stays valid for 30 minutes), then run `marcapony app deploy --direct` again.'
    : 'Deploy to the test environment and take it live with `marcapony app release` (needs `marcapony login`). To ship a hotfix straight to production instead, allow a one-time direct deploy on the app page and run `marcapony app deploy --direct`.'
  return new CliError(`${err.message} ${hint}`, {
    code: err.code,
    status: err.status,
    exitCode: EXIT.refused,
  })
}

async function withReleaseHint<T>(direct: boolean, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof CliError && err.code === 'release_only') throw releaseOnlyError(err, direct)
    throw err
  }
}

/**
 * The bundle's sha256 the way the platform computes it for the deployment:
 * the server module's bytes, then each public file's bytes in upload order,
 * then each library file's UTF-8 bytes in ascending path order, as one
 * stream. Paths are not part of it, and a bundle without library files
 * hashes as before.
 */
export function bundleHashOf(
  workerBytes: Uint8Array,
  assets: ReadonlyArray<{ content: string }>,
  libraryFiles: ReadonlyArray<LibraryFilePayload> = [],
): string {
  const hash = createHash('sha256')
  hash.update(workerBytes)
  for (const asset of assets) hash.update(Buffer.from(asset.content, 'base64'))
  for (const file of sortLibraryFiles(libraryFiles)) hash.update(Buffer.from(file.content, 'utf8'))
  return hash.digest('hex')
}

export const KEY_EXPIRY_WARNING_DAYS = 14

/** Best effort: a key that expires soon is renewed by linking again. Never fails the deploy. */
export async function warnIfKeyExpiring(
  apiRoot: string,
  apiKey: string,
  fetchImpl: typeof fetch,
  log: (message: string) => void,
  now: Date,
): Promise<void> {
  let info: Awaited<ReturnType<typeof fetchKeyInfo>>
  try {
    info = await fetchKeyInfo(apiRoot, apiKey, fetchImpl)
  } catch {
    return
  }
  // A login's session key lives an hour by design; it is renewed every command.
  if (!info?.expiresAt || info.cliLabel === 'session') return
  const days = Math.ceil((new Date(info.expiresAt).getTime() - now.getTime()) / 86_400_000)
  if (!Number.isFinite(days) || days > KEY_EXPIRY_WARNING_DAYS) return
  const command = info.cliLabel === 'ci' ? 'marcapony app link --ci' : 'marcapony app link'
  log(
    `Warning: this app key expires in ${Math.max(days, 0)} day(s), on ${info.expiresAt.slice(0, 10)}. Get a pairing code from the app page and run \`${command}\` to renew it.`,
  )
}

/**
 * What the deploy says about the runtime: a version 2 manifest goes as
 * written and the platform translates it; version 1 fields go as before.
 */
/** A mistake in `collections` is reported before the build, with every problem at once. */
function refuseInvalidCollections(config: MarcaponyConfig): void {
  // An inline shared declaration has to go, so its placement rules are moot.
  const inline = inlineSharedProblem(config.collections)
  const placement = inline ?? collectionPlacementProblem(config)
  const problems = [...collectionProblems(config.collections), ...(placement ? [placement] : [])]
  if (problems.length === 0) return
  throw new CliError(
    `${CONFIG_FILE} has ${problems.length === 1 ? 'a problem' : 'problems'} under collections:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`,
    { code: 'validation_failed' },
  )
}

/** A mistake in `accounts`, `signIn` or `signInScreen` is reported before the build too. */
function refuseInvalidSignIn(config: MarcaponyConfig): void {
  const problems = signInProblems(config)
  if (problems.length === 0) return
  throw new CliError(
    `${CONFIG_FILE} has ${problems.length === 1 ? 'a problem' : 'problems'} with sign-in:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`,
    { code: 'validation_failed' },
  )
}

/** The fields a dashboard app cannot have are reported before the build too. */
function refuseInvalidDashboard(config: MarcaponyConfig): void {
  const problems = dashboardProblems(config)
  if (problems.length === 0) return
  throw new CliError(
    `${CONFIG_FILE} has ${problems.length === 1 ? 'a problem' : 'problems'} with the dashboard placement:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`,
    { code: 'validation_failed' },
  )
}

/** A mistake in `browserFeatures` is reported before the build, with the reason for a refused feature. */
function refuseInvalidBrowserFeatures(config: MarcaponyConfig): void {
  const problems = browserFeaturesProblems(config)
  if (problems.length === 0) return
  throw new CliError(
    `${CONFIG_FILE} has ${problems.length === 1 ? 'a problem' : 'problems'} with browserFeatures:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`,
    { code: 'validation_failed' },
  )
}

/** A mistake in `notifications` is reported before the build too. */
function refuseInvalidNotifications(config: MarcaponyConfig): void {
  const problems = notificationsProblems(config)
  if (problems.length === 0) return
  throw new CliError(
    `${CONFIG_FILE} has ${problems.length === 1 ? 'a problem' : 'problems'} with notifications:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`,
    { code: 'validation_failed' },
  )
}

/** A mistake in `events`, `actions` or `actionsPath` is reported before the build too. */
function refuseInvalidEventsAndActions(config: MarcaponyConfig): void {
  const problems = eventActionProblems(config)
  if (problems.length === 0) return
  throw new CliError(
    `${CONFIG_FILE} has ${problems.length === 1 ? 'a problem' : 'problems'} with events and actions:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`,
    { code: 'validation_failed' },
  )
}

/** A mistake in `segments`, `emailTemplates` or `automationTemplates` is reported before the build too. */
function refuseInvalidBundle(config: MarcaponyConfig): void {
  const problems = bundleProblems(config)
  if (problems.length === 0) return
  throw new CliError(
    `${CONFIG_FILE} has ${problems.length === 1 ? 'a problem' : 'problems'} with the install bundle:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`,
    { code: 'validation_failed' },
  )
}

/** A mistake in `settings` is reported before the build too. */
function refuseInvalidSettings(config: MarcaponyConfig): void {
  const problems = settingsProblems(config)
  if (problems.length === 0) return
  throw new CliError(
    `${CONFIG_FILE} has ${problems.length === 1 ? 'a problem' : 'problems'} under settings:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`,
    { code: 'validation_failed' },
  )
}

/** A mistake in `libraryItems` is reported before the build too. */
function refuseInvalidLibraryItems(config: MarcaponyConfig): void {
  const problems = libraryItemProblems(config)
  if (problems.length === 0) return
  throw new CliError(
    `${CONFIG_FILE} has ${problems.length === 1 ? 'a problem' : 'problems'} with libraryItems:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`,
    { code: 'validation_failed' },
  )
}

/** The packaged components under `library/`, checked; empty when no item ships one. */
function readLibraryFiles(cwd: string, config: MarcaponyConfig): LibraryFilePayload[] {
  const collected = collectLibraryFiles(cwd, config.libraryItems)
  if (collected.ok) return collected.files
  const { problems } = collected
  throw new CliError(
    `The library components have ${problems.length === 1 ? 'a problem' : 'problems'}:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`,
    { code: 'validation_failed' },
  )
}

/**
 * What a deploy says about the library items it reserved: the new keys, and
 * a warning when reserving failed. Nothing when the platform sent no report.
 */
export function libraryItemsLines(report: LibraryItemsReservation | null | undefined): string[] {
  if (!report || typeof report !== 'object') return []
  const lines: string[] = []
  const reserved = Array.isArray(report.reserved) ? report.reserved : []
  if (reserved.length > 0) {
    lines.push(
      `Library items reserved: ${reserved.join(', ')}. The owner can place them now; they show on the site once the app writes a version.`,
    )
  }
  if (report.failed) {
    lines.push(
      `Warning: the deploy went live, but its library items could not be reserved (${report.failed.code}: ${report.failed.message}). Retry with "Apply" on the app page in the dashboard.`,
    )
  }
  return lines
}

/** Whether the manifest ships a component under `library/` (an item with `component`). */
function packagesLibrary(config: MarcaponyConfig): boolean {
  return (config.libraryItems ?? []).some((item) => item.component !== undefined)
}

/**
 * In an app that packages library components, `library/` holds their source
 * and is never a public file. When the public directory contains it (a
 * project that serves its root), it is left out; the pattern is relative to
 * the public directory.
 */
export function libraryExclusion(cwd: string, publicDir: string): string[] {
  const path = relative(publicDir, join(cwd, LIBRARY_DIR))
  if (path === '' || path.startsWith('..') || isAbsolute(path)) return []
  return [path.split(sep).join('/')]
}

/**
 * `reservationInvites` is true or false, and an invite page is opened by
 * someone who is not signed in, so a portal app can never be one.
 */
function refuseInvalidReservationInvites(config: MarcaponyConfig): void {
  const value: unknown = config.reservationInvites
  if (value !== undefined && typeof value !== 'boolean') {
    throw new CliError(
      `${CONFIG_FILE} has a problem with "reservationInvites": it must be true or false, not ${JSON.stringify(value)}.`,
      { code: 'validation_failed' },
    )
  }
  if (value !== true || config.placement !== 'portal') return
  throw new CliError(
    `${CONFIG_FILE} declares "reservationInvites": true on an app with "placement": "portal". An invite page has to be a public app: set "placement": "public" or remove "reservationInvites".`,
    { code: 'validation_failed' },
  )
}

function runtimeFieldsOf(config: MarcaponyConfig): Partial<DeploymentRequest> {
  if (isManifestV2(config)) return { manifest: manifestOf(config) }
  return {
    ...(config.compatibilityDate ? { compatibilityDate: config.compatibilityDate } : {}),
    ...(config.compatibilityFlags ? { compatibilityFlags: config.compatibilityFlags } : {}),
    ...(config.assetsConfig ? { assetsConfig: config.assetsConfig } : {}),
    ...declarationsOf(config),
  }
}

function manifestOf(config: MarcaponyConfig): Record<string, unknown> {
  const { $schema: _schema, ...manifest } = config
  return manifest
}

function declarationsOf(
  config: MarcaponyConfig,
): Pick<
  DeploymentRequest,
  'placement' | 'dataAccess' | 'reservationInvites' | 'permissions' | 'portal' | 'collections'
> {
  return {
    ...(config.placement ? { placement: config.placement } : {}),
    ...(config.dataAccess ? { dataAccess: config.dataAccess } : {}),
    ...(typeof config.reservationInvites === 'boolean'
      ? { reservationInvites: config.reservationInvites }
      : {}),
    ...(config.permissions
      ? { permissions: config.permissions.map((p) => ({ ...p, grants: p.grants ?? [] })) }
      : {}),
    ...(config.portal ? { portal: config.portal } : {}),
    ...(config.collections ? { collections: config.collections } : {}),
  }
}

/**
 * The base for this deploy, from `marcapony.lock`. Stops before the build when
 * the branch has commits this project has not seen, unless --force.
 */
function resolveBase(cwd: string, head: SourceHead, force: boolean): string | null {
  const entry = readBase(cwd, head.environmentId!)
  const rewritten = entry?.base ? (head.rewrites[entry.base] ?? entry.base) : (entry?.base ?? null)
  if (head.head === null) return rewritten
  if (entry === undefined) {
    if (force) return null
    // A clone of the environment's branch (`git clone`, then `app link`):
    // its own HEAD is the base.
    if (localGitHead(cwd) === head.head) return head.head
    throw new CliError(
      'This project has not synced with the environment yet. Run `marcapony app pull` once, then deploy.',
      { code: 'remote_changes', exitCode: EXIT.remoteChanges },
    )
  }
  if (rewritten === head.head || force) return rewritten
  throw new CliError(remoteChangesMessage(head), {
    code: 'remote_changes',
    exitCode: EXIT.remoteChanges,
  })
}

/**
 * "A forced git push landed", "Ayşe force-pushed": only a phrase without a
 * verb needs one, after a comma when the phrase ends in ", version 7".
 */
function landed(movedBy: NonNullable<SourceHead['movedBy']>): string {
  if (movedBy.kind === 'proposal') return movedBy.version === null ? ' landed' : ', landed'
  return movedBy.kind === 'push' && !movedBy.name ? ' landed' : ''
}

export function remoteChangesMessage(head: SourceHead): string {
  const who = head.movedBy
    ? `${describeMovedBy(head.movedBy)}${landed(head.movedBy)}`
    : 'The environment has new commits'
  return `${who} after your last sync. Run \`marcapony app pull\`, or \`marcapony app deploy --force\` to replace them.`
}

/** A file still holding a pull's conflict markers must not be deployed. */
function refuseConflictMarkers(cwd: string, files: string[]): void {
  for (const file of files) {
    let text: string
    try {
      text = readFileSync(join(cwd, file), 'utf8')
    } catch {
      continue
    }
    if (text.includes('\u0000')) continue
    if (CONFLICT_MARKER.test(text) && text.includes('\n=======\n')) {
      throw new CliError(`${file} still has conflict markers. Resolve them, then deploy.`, {
        exitCode: EXIT.conflicts,
      })
    }
  }
}

function safeCollect(
  cwd: string,
  config: NonNullable<ReturnType<typeof readConfig>>,
  log: (message: string) => void,
): string[] | null {
  try {
    return collectSourceFiles(cwd, config)
  } catch (err) {
    log(`Warning: source not saved (${err instanceof Error ? err.message : String(err)})`)
    return null
  }
}

/**
 * Nothing in here may fail the deploy, with one exception: git refusing the
 * push because the branch moved. A secret finding skips the push, an
 * environment without source storage skips it quietly, and any other failure
 * is a warning.
 */
async function trySourcePush(args: {
  options: DeployOptions
  apiRoot: string
  apiKey: string
  files: string[]
  /** Undefined on a platform older than the sync rule: push on the remote head as before. */
  parent: string | null | undefined
  log: (message: string) => void
  bundleHash: string
}): Promise<DeploymentSource | null> {
  const { options, apiRoot, apiKey, files, parent, log, bundleHash } = args
  const fetchImpl = options.fetchImpl ?? cliFetch
  try {
    const findings = scanForSecrets(options.cwd, files)
    const blocking = blockingFindings(findings)
    if (blocking.length > 0) {
      log('Secret scan found possible secrets:')
      for (const f of blocking) log(`  ${formatFinding(f)}`)
      log(
        blocking.some((f) => f.kind === 'provider')
          ? 'Warning: source not saved. Move the keys to `marcapony app env set` and rotate them. The deploy continues.'
          : 'Warning: source not saved. Move the values to `marcapony app env set`, or mark a high-entropy test string with a "marcapony-scan: allow" comment. The deploy continues.',
      )
      return null
    }
    const allowed = findings.filter((f) => f.allowed)
    if (allowed.length > 0) {
      log(`Secret scan: ${allowed.length} match(es) allowed by comment or test-fixture rule:`)
      for (const f of allowed) log(`  ${formatFinding(f)}`)
      if (allowed.some((f) => f.kind === 'provider')) {
        log(
          'Warning: the platform does not accept the allow comment for provider keys (Stripe, AWS, GitHub and the like). The source is saved, but that version will be blocked from reading, and removing the key in a later version does not unblock it: rotate the key.',
        )
      }
    }
    const grant = await fetchSourceGrant(apiRoot, apiKey, fetchImpl, options.sleep, {
      direct: options.direct === true,
    })
    if (!grant) {
      log('Source not saved: this environment does not store source yet')
      return null
    }
    const push = options.pushSourceImpl ?? pushSource
    let commit: string
    try {
      commit = await push({
        cwd: options.cwd,
        files,
        grant,
        // An older platform knows no base: its grant's head, else the remote head.
        parent: parent === undefined ? (grant.headBefore ?? undefined) : parent,
        message: options.message,
        bundleHash,
      })
    } finally {
      // Revokes the token at once instead of leaving it to expire.
      if (grant.grantId) {
        await closeSourceGrant(apiRoot, apiKey, grant.grantId, fetchImpl).catch(() => undefined)
      }
    }
    log(`Source saved: commit ${shortCommit(commit)} (${files.length} file(s))`)
    // As last measured, before this push; the platform measures again after its scan.
    if (grant.sourceUsage) log(formatSourceUsage(grant.sourceUsage))
    const message = options.message?.trim()
    return {
      commit,
      ...(message ? { message: message.slice(0, 500) } : {}),
      fileCount: files.length,
      sizeBytes: sourceSize(options.cwd, files),
      ...(grant.grantId ? { grantId: grant.grantId } : {}),
    }
  } catch (err) {
    // Someone pushed during the build: deploying anyway would replace their
    // change, so this one stops the deploy.
    if (err instanceof SourcePushRejectedError && parent !== undefined) {
      throw new CliError(err.message, { code: 'remote_changes', exitCode: EXIT.remoteChanges })
    }
    log(`Warning: source not saved (${err instanceof Error ? err.message : String(err)})`)
    return null
  }
}

function sourceSize(cwd: string, files: string[]): number {
  let total = 0
  for (const file of files) {
    try {
      total += statSync(join(cwd, file)).size
    } catch {
      // A file removed between collection and now just does not count.
    }
  }
  return total
}
