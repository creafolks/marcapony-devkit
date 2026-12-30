#!/usr/bin/env node
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline/promises'
import { CliError, EXIT } from './api.js'
import { runDeployDetailed } from './deploy.js'
import { readSavedCliEnv, saveCliEnv, saveLoginCliEnv } from './cli-env.js'
import { runLink } from './link.js'
import { runClone } from './clone.js'
import { runGuide } from './guide.js'
import { runProposalPull, runProposalsList } from './proposals.js'
import { runPull } from './pull.js'
import { runStatus } from './status.js'
import { readHidden, readStdin, runEnvDelete, runEnvList, runEnvSet } from './env.js'
import { runMigrateConfig } from './migrate.js'
import { runSourceDryRun } from './source-command.js'
import { runScan } from './scan.js'
import { runLogin, runLoginStatus, runLogout } from './login.js'
import { runRelease, runReleaseList, runReleaseRetry, runRollback } from './release.js'
import { CLI_VERSION } from './client-info.js'
import { serverCliNoticeSeen, startUpdateCheck } from './update-check.js'
import { runGitCredential, runRemoteAdd, runRemoteRemove } from './git-remote.js'
import {
  runAgencyClients,
  runAgencyClientsCreate,
  runAgencyLogin,
  runAgencyLogout,
} from './agency.js'

export { runLink } from './link.js'
export { runClone } from './clone.js'
export { runDeploy, runDeployDetailed } from './deploy.js'
export { runGuide } from './guide.js'
export { runPull } from './pull.js'
export { runProposalPull, runProposalsList } from './proposals.js'
export type { ConflictRegion, FileConflicts } from './three-way.js'
export { runStatus } from './status.js'
export { runEnvDelete, runEnvList, runEnvSet } from './env.js'
export { migrateConfig, runMigrateConfig } from './migrate.js'
export { runSourceDryRun } from './source-command.js'
export { runScan } from './scan.js'
export { runLogin, runLoginStatus, runLogout } from './login.js'
export { runRelease, runReleaseList, runReleaseRetry, runRollback } from './release.js'
export { runGitCredential, runRemoteAdd, runRemoteRemove } from './git-remote.js'
export * from './scan-rules.js'
export * from './lock.js'
export * from './merge.js'
export * from './config.js'
export * from './api.js'
export * from './assets.js'
export {
  agencyClientApiRoot,
  loadAgencyLogin,
  runAgencyClients,
  runAgencyClientsCreate,
  runAgencyLogin,
  runAgencyLogout,
} from './agency.js'
export * from './agents.js'
export { CLI_VERSION, projectSdkVersion, userAgent, withCliHeaders } from './client-info.js'

const VERSION = CLI_VERSION

const USAGE = `marcapony — build and deploy Marcapony apps

Usage
  marcapony login [--account <slug>] [--no-browser] [--insecure-file] [--json]
  marcapony logout [--account <slug>] [--json]
  marcapony login status [--json]
  marcapony app link [--code <code>] [--ci] [--cwd <dir>]
  marcapony app link [--app <slug>] [--env <name>] [--account <slug>]   (logged in)
  marcapony app link --refresh
  marcapony app clone <dir> --code <code>
  marcapony app deploy [--cwd <dir>] [--message <text>] [--no-source] [--force] [--direct] [--json]
  marcapony app status [--cwd <dir>] [--json]
  marcapony app pull [--cwd <dir>] [--patch] [--check] [--yes] [--json]
  marcapony app proposals list [--json]
  marcapony app proposals pull <id> [--yes] [--json]
  marcapony app env list [--show] [--json]
  marcapony app env set <NAME> [--secret]     (value from a hidden prompt or stdin)
  marcapony app env delete <NAME>
  marcapony app source --dry-run [--json]
  marcapony app migrate-config
  marcapony app remote add [--env <name>] [--name marcapony] [--json]
  marcapony app remote remove [--name marcapony] [--json]
  marcapony app release [--from <env>] [--title <text>] [--notes <text>] [--overwrite] [--acknowledge-warnings] [--yes] [--json]
  marcapony app release list [--json]
  marcapony app release retry <number> [--json]
  marcapony app rollback <number> [--yes] [--json]
  marcapony agency login [--no-browser] [--insecure-file] [--json]
  marcapony agency logout [--agency <name>] [--json]
  marcapony agency clients [--agency <name>] [--json]
  marcapony agency clients create --file <list.csv> [--dry-run] [--yes] [--json]
  marcapony scan [--cwd <dir>] [--json]
  marcapony guide [--cwd <dir>]
  marcapony git-credential <get|store|erase>   (run by git, not by hand)

Commands
  login        Log in once from this machine: the CLI shows a code, you
               approve it in the dashboard and pick the business. The login
               is kept in the system keychain, never in a project, and works
               in that one business. Unused for 90 days, it expires.
  logout       Revoke the login on the platform and remove it from the
               keychain.
  login status Every login on this machine, and the credential the current
               folder deploys with.
  app link     Logged in: pick the app and environment (or pass --app and
               --env); writes .marcapony/project.json and a data-only key for
               local runs, and every deploy uses your login. --refresh moves a
               folder linked with a pairing code to your login and revokes its
               old deploy key. Without a login:
               Exchange a one-time pairing code for this project's environment
               key. Writes .env.local, marcapony.json and AGENTS.md. Get the code
               from the app's page in your Marcapony dashboard. Keys last 90
               days; linking again renews the key and revokes your earlier one
               for the environment. With --ci the key is labelled for a
               pipeline: store it in the pipeline's secret store as
               MARCAPONY_API_KEY, and earlier keys stay valid.
  app clone    Clone an environment's saved source into a new or empty
               directory and link it with a pairing code, ready to edit and
               deploy. The read token is passed to git
               only; it is never printed or stored.
  app deploy   Run the project's build, upload the bundle, and wait until it is
               live. The target environment comes from the key — there is no
               --env flag. The project source is saved with each deploy;
               --no-source skips that for one run, and
               MARCAPONY_SOURCE_PUSH=0 skips it every time. If someone
               deployed after this project's last sync, it stops before the
               build: pull first, or pass --force to replace their changes.
               When production goes live through releases (promoted from
               test in the dashboard), a deploy with the production key is
               refused; --direct uses a one-time direct deploy the owner
               allowed on the app page.
  app status   The environment's latest saved source, this project's base
               (marcapony.lock) and the next command to run.
  app pull     Merge the environment's newer changes into your files. Conflicts
               get git's diff3 markers. Updates marcapony.lock; commit that
               file so teammates, CI and agents share the base. With --json,
               each conflicted file lists its regions with the base and both
               sides.
  app proposals
               Changes the app's owner approved in the dashboard and handed
               over to the developers. list shows them; pull <id> merges one
               into your files the same way as app pull, without moving the
               base in marcapony.lock. Deploy afterwards: the deploy that
               contains the change closes it.
  app env      The environment's own settings and secrets, injected into the
               app as env values on every deploy and applied at once to the
               running app. A value is never taken from the command line:
               type it at the hidden prompt or pipe it in. Secrets are never
               shown again.
  app release  Take the test environment's live version to production as one
               release: shows the changes and anything blocking it, asks to
               confirm, and waits until it is live. list shows the releases,
               retry <n> retries a failed one. Needs your login.
  app rollback Roll production back to an earlier release. Needs your login.
  app source   With --dry-run, list the files the next deploy saves and the
               rule that skipped each other one.
  app migrate-config
               Rewrite marcapony.json to the current format and print what
               changed.
  app remote add
               Work with plain git: adds a remote (default name marcapony)
               whose push goes to the branch of --env or of the linked
               environment, and sets this CLI as git's credential helper for
               it, in this repository's git config only. Then 'git push
               marcapony' pushes; the platform scans the push and, where the
               environment builds on push, builds and deploys it. 'git fetch
               marcapony' shows the environments' scanned heads.
  app remote remove
               Remove that remote and its credential helper lines.
  agency login For agency members: approve a code in the dashboard and pick the
               agency. The login reaches the client accounts you reach there,
               lasts 30 days and is separate from \`marcapony login\`.
  agency logout
               Revoke the agency login and remove it from the keychain.
  agency clients
               The client accounts you reach in the agency.
  agency clients create
               Open the client accounts of a CSV list with the columns domain,
               name, locales (tr or tr|en, the default first) and, when your
               agency may choose them, package and period (monthly or yearly).
               The whole list is checked before the first account. --dry-run
               shows the packages and prices and opens nothing. Running the
               same list again opens nothing twice. The domain only identifies
               the row; connect it to the client in the dashboard.
  git-credential
               Git's credential helper, set by app remote add: hands git a
               short-lived password made from your login or the folder's
               deploy key. Prints nothing else.
  scan         Run the secret scan alone over the files a deploy would save,
               for a pre-commit hook or CI. Prints path:line, the rule and the
               first four characters of the value. A line with a
               "marcapony-scan: allow" comment, or the line below it, is
               allowed and still listed.
  guide        Print the AI-readable setup guide for this project (the same
               content written to AGENTS.md), listing the SDK calls and schemas
               your app key can use.

Options
  --code <code>     Pairing code (link only; prompted when omitted)
  --account <slug>  The business (login, logout, link when logged in to several)
  --agency <name>   The agency (agency commands, when logged in to several)
  --file <path>     The list of clients (agency clients create)
  --insecure-file   Keep the login in a file only you can read, for machines
                    without a keychain
  --no-browser      Print the login URL without opening a browser
  --app, --env      The app and environment to link to (link when logged in)
  --refresh         Move a folder linked with a pairing code to your login
  --from <env>      The environment to release from (release; defaults to the
                    only one with a live version)
  --title, --notes  The release's title and notes (release)
  --overwrite       Release even though production has changes it would replace
  --acknowledge-warnings
                    Confirm a version's warnings without a prompt; use it together
                    with --yes (--yes alone stops at warnings)
  --ci              Make a key for a CI pipeline (link only)
  --cwd <dir>       Project directory (defaults to the current directory)
  --name <remote>   The git remote's name (app remote; defaults to marcapony)
  --message <text>  Version message saved with the source (deploy only)
  --no-source       Do not save the project source with this deploy
  --force           Deploy even though the environment has changes you have not
                    pulled; they are replaced, and the panel shows who did it
  --direct          Use the one-time direct deploy allowed on the app page, for a
                    production that otherwise goes live through releases
  --patch           Print the remote changes as a patch instead of applying them
  --check           Run the project's build after a pull
  --yes             Never ask; merge into files with uncommitted changes
                    (pull and proposals pull)
  --secret          Store the value as a secret (env set only)
  --show            Print setting values (env list only; secrets never)
  --json            Print the result as JSON (for scripts and agents)
  -h, --help        Show this help
  -v, --version     Show the CLI version

Updates
  Once a day the CLI checks npm for a newer version and prints one line on
  stderr when there is one. It never checks with --json or in CI; set
  MARCAPONY_NO_UPDATE_CHECK=1 to turn it off.

Exit codes
  0 done, 1 error, 2 the environment has changes to pull, 3 conflicts to
  resolve, 4 refused by the platform, 5 project not linked, 6 the secret
  scan found possible secrets, 7 not logged in or the login expired
`

export interface ParsedArgs {
  command: string[]
  flags: Record<string, string | boolean>
}

// Flags that never take a value, so the word after them stays a command or flag.
const BOOLEAN_FLAGS = new Set([
  'help',
  'h',
  'version',
  'v',
  'no-source',
  'force',
  'direct',
  'patch',
  'check',
  'yes',
  'json',
  'secret',
  'show',
  'dry-run',
  'ci',
  'insecure-file',
  'no-browser',
  'refresh',
  'overwrite',
  'acknowledge-warnings',
])

export function parseArgs(argv: string[]): ParsedArgs {
  const command: string[] = []
  const flags: Record<string, string | boolean> = {}

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (!arg.startsWith('-')) {
      command.push(arg)
      continue
    }
    const name = arg.replace(/^--?/, '')
    const next = argv[i + 1]
    if (!BOOLEAN_FLAGS.has(name) && next !== undefined && !next.startsWith('-')) {
      flags[name] = next
      i++
    } else {
      flags[name] = true
    }
  }

  return { command, flags }
}

function stringFlag(flags: Record<string, string | boolean>, name: string): string | undefined {
  const value = flags[name]
  return typeof value === 'string' ? value : undefined
}

/** Where `git-credential` reads and writes; tests pass their own. */
export interface CredentialHelperIo {
  readInput?: () => Promise<string>
  write?: (text: string) => void
  warn?: (message: string) => void
}

export async function main(argv: string[], io: CredentialHelperIo = {}): Promise<number> {
  const { command, flags } = parseArgs(argv)

  // Git runs the credential helper and reads its stdout. It answers before
  // anything else: no update check (no registry call, no notice on stderr
  // during a push), no saved-API line. The API comes from the remote's host.
  if (command[0] === 'git-credential') {
    return await runGitCredential({
      action: command[1],
      cwd: stringFlag(flags, 'cwd') ?? process.cwd(),
      env: process.env,
      input: await (io.readInput ?? (() => readStdin()))(),
      write: io.write ?? ((text) => process.stdout.write(text)),
      warn: io.warn ?? ((message) => console.error(message)),
    })
  }

  if (flags.version || flags.v) {
    console.log(VERSION)
    return 0
  }
  if (flags.help || flags.h || command.length === 0) {
    console.log(USAGE)
    return 0
  }

  // Started now so the registry answer arrives while the command runs; the
  // line, if any, is printed after the command's own output.
  const finishUpdateCheck = startUpdateCheck({ env: process.env, json: flags.json === true })
  const code = await run(command, flags)
  await finishUpdateCheck(serverCliNoticeSeen())
  return code
}

async function run(command: string[], flags: Record<string, string | boolean>): Promise<number> {
  const [namespace, action] = command
  const cwd = stringFlag(flags, 'cwd') ?? process.cwd()
  // Hidden, undocumented team escape hatch: point the CLI at a non-production
  // API (local | staging | production). Not shown in --help; end users only
  // ever reach production. Arbitrary URLs are intentionally not accepted.
  // `app link` and `login` save an explicit choice in the project, and later
  // commands there default to it, so a staging-linked project never falls
  // back to production silently. An explicit flag always wins.
  const explicitCliEnv = stringFlag(flags, 'cli-env')
  const savedCliEnv = explicitCliEnv ? undefined : readSavedCliEnv(cwd)
  const cliEnv = explicitCliEnv ?? savedCliEnv
  if (savedCliEnv && savedCliEnv !== 'production') {
    console.error(
      `Using the ${savedCliEnv} API this project was linked with (--cli-env to change).`,
    )
  }

  try {
    if (namespace === 'guide') {
      await runGuide({ cwd, cliEnv, env: process.env })
      return 0
    }
    const json = flags.json === true
    const out = json ? (m: string) => console.error(m) : (m: string) => console.log(m)
    const interactive = !json && process.stdin.isTTY === true && process.stdout.isTTY === true
    if (namespace === 'login' && action === 'status') {
      const result = await runLoginStatus({ cwd, cliEnv, env: process.env, log: out })
      if (json) console.log(JSON.stringify({ ok: true, ...result }))
      return EXIT.ok
    }
    if (namespace === 'login') {
      const result = await runLogin({
        cliEnv,
        account: stringFlag(flags, 'account'),
        insecureFile: flags['insecure-file'] === true,
        noBrowser: flags['no-browser'] === true,
        cliVersion: VERSION,
        interactive: process.stdout.isTTY === true,
        log: out,
      })
      if (explicitCliEnv) saveLoginCliEnv(cwd, explicitCliEnv)
      if (json) console.log(JSON.stringify({ ok: true, ...result }))
      return EXIT.ok
    }
    if (namespace === 'logout') {
      const result = await runLogout({
        cwd,
        cliEnv,
        account: stringFlag(flags, 'account'),
        log: out,
      })
      if (json) console.log(JSON.stringify({ ok: true, ...result }))
      return EXIT.ok
    }
    if (namespace === 'agency') {
      const base = { cliEnv, agency: stringFlag(flags, 'agency'), log: out }
      const result =
        action === 'login'
          ? await runAgencyLogin({
              cliEnv,
              log: out,
              insecureFile: flags['insecure-file'] === true,
              noBrowser: flags['no-browser'] === true,
              interactive: process.stdout.isTTY === true,
              cliVersion: VERSION,
            })
          : action === 'logout'
            ? await runAgencyLogout(base)
            : action === 'clients' && command[2] === undefined
              ? await runAgencyClients(base)
              : action === 'clients' && command[2] === 'create'
                ? await runAgencyClientsCreate({
                    ...base,
                    cwd,
                    file: stringFlag(flags, 'file'),
                    dryRun: flags['dry-run'] === true,
                    yes: flags.yes === true,
                    confirm: interactive ? askYesNo : undefined,
                  })
                : null
      if (!result) {
        throw new CliError('Usage: marcapony agency login | logout | clients [create]', {
          exitCode: EXIT.failed,
        })
      }
      if (json) console.log(JSON.stringify({ ok: true, ...result }))
      return EXIT.ok
    }
    if (namespace === 'app' && action === 'link') {
      await runLink({
        cwd,
        cliEnv,
        code: stringFlag(flags, 'code'),
        ci: flags.ci === true,
        app: stringFlag(flags, 'app'),
        envName: stringFlag(flags, 'env'),
        account: stringFlag(flags, 'account'),
        refresh: flags.refresh === true,
        env: process.env,
      })
      if (explicitCliEnv) saveCliEnv(cwd, explicitCliEnv)
      return 0
    }
    if (namespace === 'app' && action === 'release') {
      const [, , sub, number] = command
      const base = { cwd, cliEnv, log: out }
      const result =
        sub === 'list'
          ? await runReleaseList(base)
          : sub === 'retry'
            ? await runReleaseRetry({ ...base, number })
            : sub === undefined
              ? await runRelease({
                  ...base,
                  from: stringFlag(flags, 'from'),
                  title: stringFlag(flags, 'title'),
                  notes: stringFlag(flags, 'notes'),
                  overwrite: flags.overwrite === true,
                  acknowledgeWarnings: flags['acknowledge-warnings'] === true,
                  yes: flags.yes === true,
                  confirm: interactive ? askYesNo : undefined,
                })
              : null
      if (!result) {
        throw new CliError('Usage: marcapony app release [list | retry <number>]', {
          exitCode: EXIT.failed,
        })
      }
      if (json) console.log(JSON.stringify({ ok: true, ...result }))
      return EXIT.ok
    }
    if (namespace === 'app' && action === 'rollback') {
      const result = await runRollback({
        cwd,
        cliEnv,
        log: out,
        number: command[2],
        yes: flags.yes === true,
        confirm: interactive ? askYesNo : undefined,
      })
      if (json) console.log(JSON.stringify({ ok: true, ...result }))
      return EXIT.ok
    }
    if (namespace === 'app' && action === 'clone') {
      const log = json ? (m: string) => console.error(m) : (m: string) => console.log(m)
      const result = await runClone({
        cwd,
        cliEnv,
        dir: command[2],
        code: stringFlag(flags, 'code'),
        log,
      })
      if (json) console.log(JSON.stringify({ ok: true, ...result }))
      return EXIT.ok
    }
    // With --json, progress goes to stderr so stdout is one JSON document.
    const log = json ? (m: string) => console.error(m) : (m: string) => console.log(m)
    if (namespace === 'scan') {
      const result = runScan({ cwd, log })
      if (json) console.log(JSON.stringify({ ok: result.findings.length === 0, ...result }))
      return result.findings.length > 0 ? EXIT.secretsFound : EXIT.ok
    }
    if (namespace === 'app' && action === 'deploy') {
      const result = await runDeployDetailed({
        cwd,
        cliEnv,
        env: process.env,
        log,
        message: stringFlag(flags, 'message'),
        source: flags['no-source'] !== true,
        force: flags.force === true,
        direct: flags.direct === true,
        checkKeyExpiry: true,
        waitForAddress: true,
      })
      if (json) console.log(JSON.stringify({ ok: true, ...result }))
      return EXIT.ok
    }
    if (namespace === 'app' && action === 'status') {
      const result = await runStatus({ cwd, cliEnv, env: process.env, log })
      if (json) console.log(JSON.stringify({ ok: true, ...result }))
      return result.state === 'behind' || result.state === 'not_synced'
        ? EXIT.remoteChanges
        : EXIT.ok
    }
    if (namespace === 'app' && action === 'pull') {
      const interactive = !json && process.stdin.isTTY === true && process.stdout.isTTY === true
      const result = await runPull({
        cwd,
        cliEnv,
        env: process.env,
        log,
        yes: flags.yes === true,
        patch: flags.patch === true,
        check: flags.check === true,
        interactive,
        confirm: interactive ? askYesNo : undefined,
      })
      if (result.patch !== undefined && !json) process.stdout.write(result.patch)
      if (json) console.log(JSON.stringify({ ok: result.status !== 'conflicts', ...result }))
      return result.status === 'conflicts' ? EXIT.conflicts : EXIT.ok
    }
    if (namespace === 'app' && action === 'proposals') {
      const [, , sub, id] = command
      const base = { cwd, cliEnv, env: process.env, log }
      if (sub === 'list') {
        const result = await runProposalsList(base)
        if (json) console.log(JSON.stringify({ ok: true, ...result }))
        return EXIT.ok
      }
      if (sub === 'pull') {
        const interactive = !json && process.stdin.isTTY === true && process.stdout.isTTY === true
        const result = await runProposalPull({
          ...base,
          id,
          yes: flags.yes === true,
          interactive,
          confirm: interactive ? askYesNo : undefined,
        })
        if (json) console.log(JSON.stringify({ ok: result.status !== 'conflicts', ...result }))
        return result.status === 'conflicts' ? EXIT.conflicts : EXIT.ok
      }
      throw new CliError('Usage: marcapony app proposals list | pull <id>', {
        exitCode: EXIT.failed,
      })
    }
    if (namespace === 'app' && action === 'source') {
      if (flags['dry-run'] !== true) {
        throw new CliError('Usage: marcapony app source --dry-run', { exitCode: EXIT.failed })
      }
      const plan = runSourceDryRun({ cwd, log })
      if (json) console.log(JSON.stringify({ ok: true, ...plan }))
      return EXIT.ok
    }
    if (namespace === 'app' && action === 'remote') {
      const [, , sub] = command
      const name = stringFlag(flags, 'name')
      if (sub === 'add') {
        const result = await runRemoteAdd({
          cwd,
          cliEnv,
          env: process.env,
          envName: stringFlag(flags, 'env'),
          name,
          log,
        })
        if (json) console.log(JSON.stringify({ ok: true, ...result }))
        return EXIT.ok
      }
      if (sub === 'remove') {
        const result = await runRemoteRemove({ cwd, name, log })
        if (json) console.log(JSON.stringify({ ok: true, ...result }))
        return EXIT.ok
      }
      throw new CliError('Usage: marcapony app remote add | remove', { exitCode: EXIT.failed })
    }
    if (namespace === 'app' && action === 'migrate-config') {
      const result = runMigrateConfig({ cwd, log })
      if (json) console.log(JSON.stringify({ ok: true, ...result }))
      return EXIT.ok
    }
    if (namespace === 'app' && action === 'env') {
      const [, , sub, name] = command
      const base = { cwd, cliEnv, env: process.env, log }
      let result: unknown
      if (sub === 'list') {
        result = await runEnvList({ ...base, show: flags.show === true })
      } else if (sub === 'set') {
        result = await runEnvSet({
          ...base,
          name,
          secret: flags.secret === true,
          readValue: () =>
            process.stdin.isTTY ? readHidden(`Value for ${name ?? ''}: `) : readStdin(),
        })
      } else if (sub === 'delete') {
        result = await runEnvDelete({ ...base, name })
      } else {
        throw new CliError('Usage: marcapony app env list | set <NAME> | delete <NAME>', {
          exitCode: EXIT.failed,
        })
      }
      if (json) console.log(JSON.stringify({ ok: true, result }))
      return EXIT.ok
    }
    console.error(`Unknown command: ${command.join(' ')}\n`)
    console.error(USAGE)
    return EXIT.failed
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const exitCode = err instanceof CliError ? err.exitCode : EXIT.failed
    if (flags.json === true) {
      const code = err instanceof CliError ? (err.code ?? null) : null
      console.log(JSON.stringify({ ok: false, exitCode, code, message }))
    } else {
      console.error(message)
    }
    return exitCode
  }
}

async function askYesNo(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim())
  } finally {
    rl.close()
  }
}

// Only run as a CLI when invoked as the process entry, so importing the package
// (and the test suite) never executes a command. `process.argv[1]` is the path
// used to launch us, which is a SYMLINK when installed as a bin (npm/npx/bunx
// and `npm link` all symlink into a bin dir); resolve it so it matches the
// module's real path — a raw `file://${argv[1]}` compare misses under a symlink
// and the command would silently never run.
function isCliEntrypoint(): boolean {
  const invokedPath = process.argv[1]
  if (!invokedPath) return false
  try {
    return realpathSync(invokedPath) === fileURLToPath(import.meta.url)
  } catch {
    return false
  }
}

if (isCliEntrypoint()) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code
  })
}
