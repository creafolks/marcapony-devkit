import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderAgents } from '../agents'
import { CliError } from '../api'
import { dashboardProblems } from '../dashboard'
import { runDeployDetailed } from '../deploy'
import { signInProblems } from '../sign-in'

describe('dashboardProblems', () => {
  it('accepts a team app and leaves other placements alone', () => {
    expect(dashboardProblems({ placement: 'dashboard' })).toEqual([])
    expect(dashboardProblems({ placement: 'dashboard', dataAccess: 'team' })).toEqual([])
    expect(
      dashboardProblems({ placement: 'portal', dataAccess: 'customer', portal: { title: 'x' } }),
    ).toEqual([])
    expect(dashboardProblems({ dataAccess: 'account' })).toEqual([])
  })

  it('refuses a menu entry, other data access and an invite page', () => {
    expect(
      dashboardProblems({
        placement: 'dashboard',
        portal: { title: 'Orders' },
        dataAccess: 'customer',
        reservationInvites: true,
      }),
    ).toEqual([
      'portal does not apply to "placement": "dashboard": the owner sets the menu entry in the dashboard',
      'a dashboard app works with team data: "dataAccess" is "team"',
      'reservationInvites needs a public app: a dashboard app has no public address',
    ])
  })
})

describe('sign-in fields on a dashboard app', () => {
  it('are refused with a message about the dashboard', () => {
    expect(
      signInProblems({ manifest: 2, placement: 'dashboard', signIn: 'optional', signInScreen: {} }),
    ).toEqual([
      'signIn does not apply to "placement": "dashboard": the team signs in to the dashboard',
      'signInScreen does not apply to "placement": "dashboard": the team signs in to the dashboard',
    ])
  })
})

describe('AGENTS.md block', () => {
  it('carries the dashboard section with the style rules and the kit imports', () => {
    const md = renderAgents({ appName: 'orders', capabilities: [] })
    expect(md).toContain('## Apps in the Marcapony dashboard')
    expect(md).toContain('marcapony-sdk/host')
    expect(md).toContain('marcapony-sdk/ui.css')
    expect(md).toContain('`text-primary font-semibold`')
    expect(md).toContain('refuses the deploy')
  })
})

describe('deploy', () => {
  let cwd: string

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'marcapony-dashboard-'))
  })

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true })
  })

  it('stops before the build when a dashboard app declares a menu entry', async () => {
    writeFileSync(
      join(cwd, 'marcapony.json'),
      JSON.stringify({
        manifest: 2,
        app: 'orders',
        build: 'exit 1',
        placement: 'dashboard',
        dataAccess: 'team',
        portal: { title: 'Orders' },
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
    expect((failure as CliError).message).toContain('portal does not apply')
    expect(calls).toEqual([])
  })
})
