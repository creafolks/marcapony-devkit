import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CliError } from '../api'
import { runDeployDetailed } from '../deploy'
import { eventActionProblems } from '../events-actions'

interface RuleCase {
  case: string
  manifest: Record<string, unknown>
  ok: boolean
}

// The platform's own cases for these fields, kept in step with it.
const rules = JSON.parse(
  readFileSync(join(import.meta.dir, 'fixtures', 'event-action-rules.json'), 'utf8'),
) as { cases: RuleCase[] }

describe('the event and action rules fixture', () => {
  for (const rule of rules.cases) {
    it(rule.case, () => {
      const problems = eventActionProblems({ manifest: 2, ...rule.manifest })
      expect(problems.length === 0).toBe(rule.ok)
    })
  }
})

const PRIZE_WON = {
  name: 'prize_won',
  label: 'Prize won',
  fields: [{ key: 'prize', label: 'Prize', type: 'string' }],
}

const ADD_POINTS = {
  name: 'add_points',
  label: 'Add points',
  description: 'Adds loyalty points to a customer.',
  effect: 'write',
  input: [{ key: 'points', label: 'Points', type: 'number', required: true }],
}

describe('eventActionProblems', () => {
  it('accepts a file without the fields, in either format', () => {
    expect(eventActionProblems({})).toEqual([])
    expect(eventActionProblems({ manifest: 2 })).toEqual([])
  })

  it('asks for the second format', () => {
    expect(
      eventActionProblems({ events: [PRIZE_WON], actions: [ADD_POINTS], actionsPath: '/_actions' }),
    ).toEqual([
      'events needs "manifest": 2',
      'actions needs "manifest": 2',
      'actionsPath needs "manifest": 2',
    ])
  })

  it('reports every problem with where it is', () => {
    const problems = eventActionProblems({
      manifest: 2,
      permissions: [{ id: 'points.read', label: 'Read points' }],
      events: [
        { name: 'Prize', label: 'Prize won', colour: 'red' },
        {
          ...PRIZE_WON,
          fields: [
            { key: 'prize', label: 'Prize', type: 'json' },
            { key: 'prize', label: 'Prize', type: 'string' },
          ],
        },
        PRIZE_WON,
      ],
      actions: [
        {
          name: 'add_points',
          label: 'Add points',
          effect: 'delete',
          callers: ['customer', 'app'],
          permission: 'points.manage',
        },
      ],
      actionsPath: '/_marcapony/actions',
    })
    expect(problems).toEqual([
      'events[0].colour is not a known field',
      'events[0].name must be lower case letters, digits and underscores, starting with a letter (at most 48)',
      'events[1].fields[0].type must be one of string, number, boolean, date',
      'events[1].fields[1].key "prize" is duplicated',
      'events[2].name "prize_won" is duplicated',
      'actions[0].description is required: a text of 1 to 500 characters that says what the action does',
      'actions[0].effect must be "read" or "write"',
      'actions[0].callers: "customer" is reserved and not available yet',
      'actions[0].callers must list only automation, agent, member',
      'actions[0].permission: action "add_points" names the permission "points.manage", which is not an id under permissions; declare it there or remove it from the action',
      'actionsPath may not be under /_marcapony/, which belongs to the platform',
    ])
  })

  it('checks that customer and recordedBy name string fields of the event', () => {
    const fields = [
      { key: 'customerId', label: 'Customer', type: 'string' },
      { key: 'staffUserId', label: 'Recorded by', type: 'string' },
      { key: 'visits', label: 'Visits', type: 'number' },
    ]
    const visit = { name: 'visit_recorded', label: 'Visit', fields }
    expect(
      eventActionProblems({
        manifest: 2,
        events: [{ ...visit, customer: 'customerId', recordedBy: 'staffUserId' }],
      }),
    ).toEqual([])
    expect(
      eventActionProblems({
        manifest: 2,
        events: [
          { ...visit, customer: 'clientId', recordedBy: 'visits' },
          { name: 'note_added', label: 'Note added', customer: 'customerId' },
        ],
      }),
    ).toEqual([
      "events[0].customer must be the key of one of the event's fields, the string field that holds the customer's id",
      'events[0].recordedBy names the field "visits", which must be of type string',
      "events[1].customer must be the key of one of the event's fields, the string field that holds the customer's id",
    ])
  })

  it('refuses a permission the file does not declare, naming the action', () => {
    const problem =
      'actions[0].permission: action "add_points" names the permission "points.manage", which is not an id under permissions; declare it there or remove it from the action'
    const actions = [{ ...ADD_POINTS, permission: 'points.manage' }]
    expect(eventActionProblems({ manifest: 2, actions })).toEqual([problem])
    expect(eventActionProblems({ manifest: 2, permissions: [], actions })).toEqual([problem])
    expect(
      eventActionProblems({
        manifest: 2,
        permissions: [{ id: 'points.read', label: 'Read points' }],
        actions,
      }),
    ).toEqual([problem])
  })

  it('accepts a permission the file declares', () => {
    expect(
      eventActionProblems({
        manifest: 2,
        permissions: [
          { id: 'points.read', label: 'Read points' },
          { id: 'points.manage', label: 'Manage points' },
        ],
        actions: [{ ...ADD_POINTS, permission: 'points.manage' }],
      }),
    ).toEqual([])
  })

  it('reports an undeclared permission for the action that names it', () => {
    expect(
      eventActionProblems({
        manifest: 2,
        permissions: [{ id: 'points.read', label: 'Read points' }],
        actions: [
          { ...ADD_POINTS, permission: 'points.read' },
          { ...ADD_POINTS, name: 'reset_points', permission: 'points.reset' },
        ],
      }),
    ).toEqual([
      'actions[1].permission: action "reset_points" names the permission "points.reset", which is not an id under permissions; declare it there or remove it from the action',
    ])
  })

  it('leaves a permissions field that is not a list to the platform', () => {
    expect(
      eventActionProblems({
        manifest: 2,
        permissions: 'points.manage',
        actions: [{ ...ADD_POINTS, permission: 'points.manage' }],
      }),
    ).toEqual([])
  })
})

describe('the published schema', () => {
  const schema = JSON.parse(
    readFileSync(new URL('../../manifest.schema.json', import.meta.url), 'utf8'),
  ) as { properties: Record<string, Record<string, unknown> | undefined> }

  it('knows the three fields', () => {
    expect(schema.properties.events?.maxItems).toBe(20)
    expect(schema.properties.actions?.maxItems).toBe(20)
    expect(schema.properties.actionsPath?.default).toBe('/_actions')
  })
})

describe('deploying events and actions', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mp-events-actions-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function write(file: string, content: string): void {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), content)
  }

  function project(config: Record<string, unknown>): void {
    write(
      'marcapony.json',
      JSON.stringify({ manifest: 2, app: 'wheel', build: 'echo build', ...config }),
    )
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

  it('sends them inside the manifest, to the check and to the deploy', async () => {
    project({ events: [PRIZE_WON], actions: [ADD_POINTS], actionsPath: '/hooks/actions' })
    const { posts, fetchImpl } = recorder()
    await runDeployDetailed({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {},
      log: () => {},
    })
    expect(posts).toHaveLength(2)
    for (const post of posts) {
      const manifest = post.body.manifest as Record<string, unknown>
      expect(manifest.events).toEqual([PRIZE_WON])
      expect(manifest.actions).toEqual([ADD_POINTS])
      expect(manifest.actionsPath).toBe('/hooks/actions')
    }
  })

  it('stops before the build and before any request when a declaration is wrong', async () => {
    project({ actions: [{ ...ADD_POINTS, callers: ['public'] }] })
    const { posts, fetchImpl } = recorder()
    let built = false
    const failure = await runDeployDetailed({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {
        built = true
      },
      log: () => {},
    }).catch((err: unknown) => err)
    expect(failure).toBeInstanceOf(CliError)
    expect((failure as CliError).message).toContain('with events and actions')
    expect((failure as CliError).message).toContain('"public" is reserved')
    expect(built).toBe(false)
    expect(posts).toHaveLength(0)
  })

  it('stops before the build when an action names an undeclared permission', async () => {
    project({ actions: [{ ...ADD_POINTS, permission: 'points.manage' }] })
    const { posts, fetchImpl } = recorder()
    let built = false
    const failure = await runDeployDetailed({
      cwd: dir,
      cliEnv: 'local',
      env: {},
      source: false,
      fetchImpl,
      runBuild: () => {
        built = true
      },
      log: () => {},
    }).catch((err: unknown) => err)
    expect(failure).toBeInstanceOf(CliError)
    expect((failure as CliError).message).toContain(
      'action "add_points" names the permission "points.manage"',
    )
    expect(built).toBe(false)
    expect(posts).toHaveLength(0)
  })
})
