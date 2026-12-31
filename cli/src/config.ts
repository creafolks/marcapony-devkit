import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CollectionEntry } from './collections.js'
import type { ActionDeclaration, EventDeclaration } from './events-actions.js'
import type { SignInScreenDeclaration } from './sign-in.js'
import type {
  AutomationTemplateDeclaration,
  EmailTemplateDeclaration,
  SegmentPresetDeclaration,
} from './bundle.js'
import type { LibraryItemDeclaration } from './library.js'

/**
 * `marcapony.json` — the project's link to its Marcapony app. Written by
 * `marcapony app link`, read by `marcapony app deploy`. Deliberately small:
 * which app, how to build, and what to upload.
 */
export interface MarcaponyConfig {
  /** Editor completion for the fields; ignored by the CLI. */
  $schema?: string
  /**
   * The format version: 2 or 3, or absent for the first format. Version 3 is
   * version 2 plus the install bundle (`segments`, `emailTemplates`,
   * `automationTemplates`) and `libraryItems`.
   */
  manifest?: 2 | 3
  /** App slug, as issued by the platform. */
  app: string
  /** Build command run before bundling (e.g. `bun run build`). */
  build: string
  /** The built server module, exporting `{ fetch(request, env, ctx) }`. Version 2. */
  server?: string
  /** The built public files, and files in it that are never uploaded. Version 2. */
  public?: { dir?: string; ignore?: string[] }
  /** Paths that always reach the server, and what a missing page serves. Version 2. */
  routes?: { server?: string[]; notFound?: 'spa' | 'page' | 'none' }
  /** The Marcapony runtime version, `YYYY-MM`. Version 2. */
  runtime?: string
  /** Files never saved with the source, in gitignore syntax (`!` re-includes). Version 2. */
  ignore?: string[]
  /** The settings and secrets the app needs, set per environment. Version 2. */
  env?: Record<string, { secret?: boolean; required?: boolean; description?: string }>
  /** Version 1: the built server module. */
  worker?: string
  /** Version 1: the built public files. */
  assets?: string
  /** Version 1: static file behaviour, replaced by `routes` in version 2. */
  assetsConfig?: Record<string, unknown>
  /** Version 1: replaced by `runtime` in version 2. */
  compatibilityDate?: string
  compatibilityFlags?: string[]
  /**
   * Where the app lives: `portal` (only inside the customer portal, behind its
   * login, receives a signed identity), `dashboard` (used by the account's team
   * inside the Marcapony dashboard: no public address, works with team data) or
   * `public` (its own address, open to anyone; with `accounts: "customers"`
   * visitors can also sign in with the portal's accounts).
   * Omitted leaves the stored placement alone; a deploy can move an app into the
   * portal, or a team app from the portal to the dashboard, but never back out.
   * Where the platform reports requests, a placement it does not apply at
   * deploy becomes a request the owner approves on the app's page instead.
   */
  placement?: 'portal' | 'public' | 'dashboard'
  /**
   * Who can sign in to the app. `portal`: the account's portal customers. On a
   * public app sign-in is then always optional: anyone opens the app, and a
   * visitor who signs in (from the app with `marcapony-sdk/browser`, or through
   * the portal's sign-in pages) is identified on requests, with
   * `"dataAccess": "customer"`. The app is not listed in the portal or opened
   * inside it. Sign-in from inside the app (the routes under `/_marcapony/`)
   * needs runtime 2026-12 or newer. A portal app always uses the portal's
   * accounts, so it may leave this out. `none` (or omitted on a public app):
   * nobody signs in. Dashboard apps take no `accounts`. Omitted leaves the
   * stored value alone; a change the platform does not apply at deploy becomes
   * a request the owner approves on the app's page. Version 2.
   */
  /** `customers`; `portal` is its older name and still works. */
  accounts?: 'none' | 'customers' | 'portal'
  /**
   * Whose data the app works with. On the site: `account` (every customer's
   * records, for integrations and back-office tools) or `visitor` (catalog,
   * bookings and form entries only). In the portal, or on a public app with
   * `accounts: "customers"`: `customer` (signed-in customers, `me.*`); in the
   * portal also `team` (team members). A deploy can only narrow it,
   * or pick `customer` / `team` when it moves the app into the portal; a wider
   * value becomes a request the owner approves on the app's page in the
   * dashboard. Omitted leaves the stored value alone.
   */
  dataAccess?: 'account' | 'visitor' | 'customer' | 'team'
  /**
   * The API scopes the app's server key needs (`products:read`, ...), as
   * names or `{ scope, reason }`; at most 50. Declared means requested: each
   * deploy grants the scopes that only read published storefront data (or,
   * in the portal, only the signed-in person's own data) and turns every
   * other one into a request the business owner approves on the app's page in
   * the dashboard. A scope an earlier deploy declared and this one does not is
   * removed; scopes the owner added in the dashboard stay. Omitted leaves the
   * app's scopes alone. The platform checks the names, not the CLI.
   * Version 2.
   */
  apiScopes?: Array<string | { scope: string; reason?: string }>
  /**
   * The app is the page a reservation invite link opens: it reads the token
   * from the address fragment (`#invite=<token>`) and calls
   * `reservationInvites.get` and `book`. Without this, an app that holds the
   * invite permission is not offered as an invite link app. The declaration
   * belongs to the deployed version: every deploy must carry it, and a deploy
   * that leaves it out turns the invite page off.
   */
  reservationInvites?: boolean
  /**
   * The browser features the app's frame may use in the portal and the
   * dashboard, as names or `{ feature, reason: { tr, en } }` with a short
   * reason the owner reads; at most 12. `fullscreen`, `clipboard-write`,
   * `web-share` and `screen-wake-lock` are given at deploy; `camera`,
   * `microphone`, `geolocation`, `display-capture`, `clipboard-read`,
   * `payment`, `publickey-credentials-get` and `storage-access` wait for the
   * business owner's approval on the app's page. `notifications` and
   * hardware (`usb`, `serial`, `hid`, `bluetooth`, `midi`) are refused.
   * Version 2.
   */
  browserFeatures?: Array<string | { feature: string; reason?: { tr?: string; en?: string } }>
  /**
   * The notifications the app sends its customers with
   * `mp.notifications.send`: 1 to 10 categories, each a switch the customer
   * has in the portal. Only `kind: "transactional"`. Needs
   * `"dataAccess": "customer"` and the `notifications:send` scope in
   * `apiScopes`. Version 2.
   */
  notifications?: {
    categories: Array<{
      id: string
      label: { tr: string; en?: string }
      kind: 'transactional'
      emailFallback?: boolean
    }>
  }
  /**
   * The permissions the app offers; the owner picks who gets which in the
   * dashboard. `grants` names platform permissions (customer apps:
   * `reservations.own.read`, `reservations.own.create`, `reservations.own.cancel`,
   * `orders.own.read`, `profile.own.read`, `payment-links.own.read`,
   * `forms.own.read`, `deals.own.read`, `deals.own.create`,
   * `quotes.own.read`, `records.own.read`, `records.own.write`,
   * `records.shared.read`, and for marketplace sellers `products.own.read`,
   * `products.own.write`, which the owner can only give to a portal role;
   * team tools: `reservations.read`, `reservations.write`, `orders.read`,
   * `customers.read`, `products.read`, `products.write`,
   * `records.shared.team.read`, `records.shared.team.write`) or is empty for a
   * permission only the app interprets. A customer's pass for the till QR:
   * `customer-pass.own.issue`.
   *
   * `level` makes a permission one for the business's staff (portal users
   * whose role the owner marked as a staff role). `staff` permissions go to
   * every staff role at once; `manager` ones are given one by one. Only staff
   * permissions may carry the staff grants `customers.staff.identify`,
   * `customers.staff.search`, `records.customer.staff.read`,
   * `records.customer.staff.write`, `records.shared.staff.read` and
   * `records.shared.staff.write` (without a level these count as `manager`).
   * Customers never get a staff permission.
   */
  permissions?: Array<{
    id: string
    label: string
    grants?: string[]
    level?: 'staff' | 'manager'
  }>
  /**
   * How a portal app appears in the portal's menu: its title (defaults to the
   * app name), an icon name and its position. Also editable on the app's page
   * in the dashboard; a deploy that carries it overwrites that.
   */
  portal?: {
    title?: string
    icon?: string
    sortOrder?: number
    /** The server route that answers the app's summary for the portal's home page. */
    summaryPath?: string
  }
  /**
   * Replaced by `accounts`; still accepted for a while, with a warning. A
   * portal app always requires sign-in, and a public app with
   * `accounts: "customers"` always makes it optional, so the field says nothing
   * new. `required` on a public app is refused. Version 2.
   * @deprecated Use `placement` and `accounts`.
   */
  signIn?: 'required' | 'optional'
  /**
   * How the portal's sign-in and registration pages look when a visitor is
   * sent there from this app: a title, a text, a logo, the layout and the
   * background. Values only, no code or styles; images are paths in the app's
   * public files. The owner can switch it off on the app's page in the
   * dashboard. Apps that use portal accounts only (`accounts: "customers"`, or a
   * portal app). Version 2.
   */
  signInScreen?: SignInScreenDeclaration
  /**
   * The records the app keeps for each signed-in customer (apps with
   * `"dataAccess": "customer"`: in the portal, or public with
   * `accounts: "customers"`), read and written through `me.records(name)` in the
   * SDK.
   * Omitted leaves the stored collections alone; an empty list removes them
   * (their records are kept for 30 days).
   */
  collections?: CollectionEntry[]
  /**
   * What the app can say happened. The server emits one with
   * `mp.events.emit(name, data)`, and the owner can start an automation from
   * it. At most 20. Version 2.
   */
  events?: EventDeclaration[]
  /**
   * What the app can be asked to do: handlers the platform calls on the app's
   * server, from an automation or for a person. At most 20. Version 2.
   */
  actions?: ActionDeclaration[]
  /** Where the platform sends action calls. Default `/_actions`. Version 2. */
  actionsPath?: string
  /**
   * Customer segment presets the owner can install from the app, on their own
   * or with an automation template. At most 10. Version 3.
   */
  segments?: SegmentPresetDeclaration[]
  /** E-mail templates the app's automation templates send. At most 10. Version 3. */
  emailTemplates?: EmailTemplateDeclaration[]
  /**
   * Ready-made automation rules the owner installs from the app as paused
   * drafts, with their segments and e-mail templates. At most 10. Version 3.
   */
  automationTemplates?: AutomationTemplateDeclaration[]
  /**
   * Components the app contributes to the account's business library. With
   * `component` the app ships it under `library/<key>/` (Marcapony listings);
   * without it the app's server writes it per account with
   * `mp.libraryItems.write()`, which needs the `library:write` permission the
   * deploy gives the app's key. At most 20. Version 3.
   */
  libraryItems?: LibraryItemDeclaration[]
  /**
   * What an account fills in when it installs the app from the Hub; each
   * becomes an environment value. A setting with a `source` is linked to an
   * account value (business record or site theme) and only overrides it.
   * Checked by `settingsProblems` (settings.ts). Version 2.
   */
  settings?: Array<Record<string, unknown>>
}

export const CONFIG_FILE = 'marcapony.json'

/** What `link` and `deploy` print after they rewrite the manifest's `app`. */
export function appRenamedLine(from: string, to: string): string {
  return `  ${CONFIG_FILE} "app" updated from "${from}" to "${to}"`
}
/** Where `link` writes the key for a version 2 project. */
export const ENV_FILE = '.env.local'
/** Where version 1 projects keep it; still read as a fallback. */
export const LEGACY_ENV_FILE = '.dev.vars'
export const GITIGNORE_FILE = '.gitignore'

/** Where the build puts the server and the public files, unless the manifest says otherwise. */
export const MANIFEST_DEFAULTS = {
  server: 'dist/server/index.js',
  publicDir: 'dist/client',
} as const

/** The newest Marcapony runtime version; new projects pin it. */
export const NEWEST_RUNTIME = '2026-10'
export const SCHEMA_REF = './node_modules/marcapony/manifest.schema.json'

/** The newest format version; `migrate-config` moves a file to it. */
export const NEWEST_MANIFEST = 3

/** Whether the file is in the second format or later (version 2 or 3). */
export function isManifestV2(config: Pick<MarcaponyConfig, 'manifest'>): boolean {
  return config.manifest === 2 || config.manifest === 3
}

/** The built server module, for either format. */
export function serverPathOf(config: MarcaponyConfig): string {
  if (isManifestV2(config)) return config.server ?? MANIFEST_DEFAULTS.server
  return config.worker ?? MANIFEST_DEFAULTS.server
}

/** The built public files directory, if the app has one. */
export function publicDirOf(config: MarcaponyConfig, cwd?: string): string | undefined {
  if (!isManifestV2(config)) return config.assets
  if (config.public?.dir) return config.public.dir
  return cwd && existsSync(join(cwd, MANIFEST_DEFAULTS.publicDir))
    ? MANIFEST_DEFAULTS.publicDir
    : undefined
}

/** The local file the key lives in: the v2 name, or the v1 one where that is what the project has. */
export function envFileOf(cwd: string, config: Pick<MarcaponyConfig, 'manifest'> | null): string {
  if (config && !isManifestV2(config)) return LEGACY_ENV_FILE
  if (!existsSync(join(cwd, ENV_FILE)) && existsSync(join(cwd, LEGACY_ENV_FILE))) {
    return LEGACY_ENV_FILE
  }
  return ENV_FILE
}

/**
 * The CLI targets one of a fixed set of known API roots. Production is the
 * default; the hidden `--cli-env` flag lets the Marcapony team point at staging
 * or local for testing. There is deliberately no way to pass an arbitrary URL —
 * an end user can only ever reach production.
 */
const API_ROOTS = {
  production: 'https://api.marcapony.com',
  staging: 'https://staging-api.marcapony.com',
  local: 'http://localhost:4000',
} as const

export type CliEnv = keyof typeof API_ROOTS
const DEFAULT_CLI_ENV: CliEnv = 'production'

export function isCliEnv(name: string): name is CliEnv {
  return Object.hasOwn(API_ROOTS, name)
}

/**
 * The environment whose API this URL points at, compared by origin (so a
 * trailing slash or an `/ext/v1` path still matches), or undefined for any
 * other host.
 */
export function cliEnvOfApiRoot(url: string): CliEnv | undefined {
  let origin: string
  try {
    origin = new URL(url).origin
  } catch {
    return undefined
  }
  return (Object.keys(API_ROOTS) as CliEnv[]).find(
    (name) => new URL(API_ROOTS[name]).origin === origin,
  )
}

export function resolveApiRoot(cliEnv?: string): string {
  const name = (cliEnv ?? DEFAULT_CLI_ENV) as CliEnv
  const root = API_ROOTS[name]
  if (!root) {
    throw new Error(
      `Unknown environment "${cliEnv}". Expected one of: ${Object.keys(API_ROOTS).join(', ')}.`,
    )
  }
  return root
}

export function parseEnvLines(content: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of content.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim()
  }
  return out
}

/**
 * Update-or-append each key, preserving surrounding lines and comments — a
 * project's `.dev.vars` holds far more than our two entries.
 */
export function upsertEnvLines(content: string, updates: Record<string, string>): string {
  const lines = content.length > 0 ? content.split('\n') : []
  const remaining = { ...updates }

  const updated = lines.map((line) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) return line
    const eq = trimmed.indexOf('=')
    if (eq <= 0) return line
    const key = trimmed.slice(0, eq).trim()
    if (key in remaining) {
      const value = remaining[key]!
      delete remaining[key]
      return `${key}=${value}`
    }
    return line
  })

  const appended = Object.entries(remaining).map(([k, v]) => `${k}=${v}`)
  if (appended.length === 0) return updated.join('\n')

  const body = updated.join('\n')
  const separator = body.length === 0 || body.endsWith('\n') ? '' : '\n'
  return `${body}${separator}${appended.join('\n')}\n`
}

export function readConfig(cwd: string): MarcaponyConfig | null {
  const path = join(cwd, CONFIG_FILE)
  if (!existsSync(path)) return null
  return JSON.parse(readFileSync(path, 'utf8')) as MarcaponyConfig
}

export function writeConfig(cwd: string, config: MarcaponyConfig): void {
  writeFileSync(join(cwd, CONFIG_FILE), `${JSON.stringify(config, null, 2)}\n`)
}

export function readEnvFile(cwd: string, file: string = ENV_FILE): string {
  const path = join(cwd, file)
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

export function writeEnvFile(cwd: string, content: string, file: string = ENV_FILE): void {
  writeFileSync(join(cwd, file), content)
}

/**
 * `.dev.vars` holds a live key with the app's data scopes plus apps:deploy, and
 * `marcapony app link` can run in any project — including one whose .gitignore
 * never heard of the file. Committing it publishes the tenant's credential, so
 * ignore it before the key is written rather than trusting a scaffold to have
 * done it. Returns true when this call added the entry.
 */
export function ensureEnvFileIgnored(cwd: string, file: string = ENV_FILE): boolean {
  const path = join(cwd, GITIGNORE_FILE)
  const current = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const alreadyIgnored = current
    .split('\n')
    .map((line) => line.trim())
    .some(
      (line) =>
        line === file || line === `/${file}` || (file.startsWith('.env') && line === '.env*'),
    )
  if (alreadyIgnored) return false

  const separator = current.length === 0 || current.endsWith('\n') ? '' : '\n'
  writeFileSync(path, `${current}${separator}${file}\n`)
  return true
}

/**
 * The deploy credential: an exported env var wins (CI), otherwise the key
 * `marcapony app link` wrote into `.env.local` (or `.dev.vars` in a project
 * linked before version 2).
 */
/** The API URL a key-linked folder was linked against (`MARCAPONY_API_URL`), if any. */
export function readLinkedApiUrl(cwd: string): string | null {
  return (
    parseEnvLines(readEnvFile(cwd, ENV_FILE)).MARCAPONY_API_URL ??
    parseEnvLines(readEnvFile(cwd, LEGACY_ENV_FILE)).MARCAPONY_API_URL ??
    null
  )
}

export function resolveApiKey(cwd: string, env: NodeJS.ProcessEnv): string | null {
  if (env.MARCAPONY_API_KEY) return env.MARCAPONY_API_KEY
  return (
    parseEnvLines(readEnvFile(cwd, ENV_FILE)).MARCAPONY_API_KEY ??
    parseEnvLines(readEnvFile(cwd, LEGACY_ENV_FILE)).MARCAPONY_API_KEY ??
    null
  )
}

/**
 * Best-effort defaults for a fresh link: the server entry from a wrangler
 * config when one exists (it is dev plumbing here, never a deploy path), and
 * the public files directory when the build already made it.
 */
export function detectDefaults(cwd: string): { server: string; publicDir?: string } {
  let server: string = MANIFEST_DEFAULTS.server
  for (const name of ['wrangler.jsonc', 'wrangler.json']) {
    const path = join(cwd, name)
    if (!existsSync(path)) continue
    // Line-scan rather than parse: wrangler.jsonc allows comments and trailing
    // commas, and a config read must never be the thing that fails a link.
    const match = readFileSync(path, 'utf8').match(/"main"\s*:\s*"([^"]+)"/)
    if (match?.[1]) {
      server = match[1].replace(/^\.\//, '')
      break
    }
  }
  const publicDir = existsSync(join(cwd, MANIFEST_DEFAULTS.publicDir))
    ? MANIFEST_DEFAULTS.publicDir
    : undefined
  return publicDir ? { server, publicDir } : { server }
}
