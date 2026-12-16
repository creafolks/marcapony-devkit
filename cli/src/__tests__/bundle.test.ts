import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { bundleProblems } from '../bundle'

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    manifest: 3,
    events: [{ name: 'stamp_added', label: 'Stamp added' }],
    actions: [{ name: 'add_stamp', label: 'Add stamp' }],
    segments: [
      {
        key: 'lapsed',
        name: { tr: 'Gelmeyenler', en: 'Lapsed customers' },
        params: [{ name: 'days', type: 'number', label: { tr: 'Gün' }, default: 21 }],
        rules: {
          match: 'all',
          conditions: [{ field: 'lastVisitAt', op: 'notWithinDays', value: '{{params.days}}' }],
        },
      },
    ],
    emailTemplates: [
      {
        key: 'win-back',
        name: { tr: 'Geri kazanma' },
        versions: [
          { locale: 'tr', subject: 'Sizi özledik', html: '<a href="{{optOutUrl}}">x</a>' },
        ],
      },
    ],
    automationTemplates: [
      {
        key: 'win-back',
        title: { tr: 'Geri kazanma' },
        commercial: true,
        params: [{ name: 'days', type: 'number', label: { tr: 'Gün' }, default: 21 }],
        segments: ['lapsed'],
        emailTemplates: ['win-back'],
        rule: {
          name: { tr: '{{params.days}} gün' },
          trigger: { type: 'event', events: ['segment.entered'], segment: 'lapsed' },
          actions: [{ type: 'send_email', config: { emailTemplate: 'win-back', to: 'contact' } }],
        },
      },
    ],
    ...overrides,
  }
}

describe('bundleProblems', () => {
  it('accepts a valid bundle and an absent one', () => {
    expect(bundleProblems(manifest())).toEqual([])
    expect(bundleProblems({ manifest: 2 })).toEqual([])
  })

  it('needs manifest 3', () => {
    expect(bundleProblems(manifest({ manifest: 2 }))).toEqual([
      'segments needs "manifest": 3',
      'emailTemplates needs "manifest": 3',
      'automationTemplates needs "manifest": 3',
    ])
  })

  it('refuses a key used twice', () => {
    const base = manifest()
    const segments = base.segments as unknown[]
    base.segments = [...segments, segments[0]]
    expect(bundleProblems(base)).toEqual(['segments[1].key "lapsed" is used twice'])
  })

  it('refuses a placeholder that names no parameter', () => {
    const base = manifest()
    const template = (base.automationTemplates as Array<{ rule: { name: unknown } }>)[0] as {
      rule: { name: unknown }
    }
    template.rule.name = { tr: '{{params.missing}}' }
    expect(bundleProblems(base)).toContain(
      'automationTemplates[0].rule reads {{params.missing}}, which is not one of its params',
    )
  })

  it('refuses a commercial mail without the opt-out link', () => {
    const base = manifest()
    const email = (base.emailTemplates as Array<{ versions: Array<{ html: string }> }>)[0] as {
      versions: Array<{ html: string }>
    }
    email.versions = [{ html: '<p>Hello</p>' }]
    expect(bundleProblems(base).some((line) => line.includes('{{optOutUrl}}'))).toBe(true)
  })

  it("refuses a trigger's opt-out variable on a rule whose events do not share it", () => {
    const base = manifest()
    const email = (base.emailTemplates as Array<{ versions: Array<{ html: string }> }>)[0] as {
      versions: Array<{ html: string }>
    }
    email.versions = [{ html: '<a href="{{visit.optOutUrl}}">x</a>' }]
    expect(bundleProblems(base).some((line) => line.includes('{{optOutUrl}}'))).toBe(true)
    email.versions = [{ html: '<a href="{{segment.optOutUrl}}">x</a>' }]
    expect(bundleProblems(base)).toEqual([])
  })

  it('refuses a fixed address the developer picks and the sealed switches', () => {
    const base = manifest()
    const template = (base.automationTemplates as Array<Record<string, unknown>>)[0] as Record<
      string,
      unknown
    >
    template.commercial = false
    template.rule = {
      name: { tr: 'x' },
      trigger: { type: 'event', events: ['order.paid'] },
      actions: [
        {
          type: 'send_email',
          config: {
            emailTemplate: 'win-back',
            to: 'fixed',
            address: 'dev@example.com',
            coupon: {},
          },
        },
      ],
    }
    expect(bundleProblems(base)).toEqual([
      'automationTemplates[0].rule.actions[0].config.address is exactly one {{params.<name>}} of a required text param without a default, so the owner types it',
      'automationTemplates[0].rule.actions[0].config.coupon is not available in a template',
    ])
  })

  it('refuses a fixed address param with a default or not required, and accepts a typed one', () => {
    const run = (param: Record<string, unknown>): string[] => {
      const base = manifest()
      const template = (base.automationTemplates as Array<Record<string, unknown>>)[0] as Record<
        string,
        unknown
      >
      template.commercial = false
      template.params = [param]
      template.rule = {
        name: { tr: 'x' },
        trigger: { type: 'event', events: ['order.paid'] },
        actions: [
          {
            type: 'send_email',
            config: { emailTemplate: 'win-back', to: 'fixed', address: '{{params.notifyTo}}' },
          },
        ],
      }
      return bundleProblems(base)
    }
    const label = { tr: 'Adres' }
    expect(
      run({ name: 'notifyTo', type: 'text', required: true, default: 'dev@example.com', label }),
    ).toHaveLength(1)
    expect(run({ name: 'notifyTo', type: 'text', label })).toHaveLength(1)
    expect(run({ name: 'notifyTo', type: 'text', required: true, label })).toEqual([])
  })

  it('refuses an action the app does not declare and an appId', () => {
    const base = manifest()
    const template = (base.automationTemplates as Array<Record<string, unknown>>)[0] as Record<
      string,
      unknown
    >
    template.commercial = false
    template.rule = {
      name: { tr: 'x' },
      trigger: { type: 'event', appEvents: ['stamp_added'] },
      actions: [{ type: 'run_app_action', config: { appId: 'x', action: 'nope' } }],
    }
    expect(bundleProblems(base)).toEqual([
      "automationTemplates[0].rule.actions[0].config leaves out appId: a template calls the app's own actions",
      "automationTemplates[0].rule.actions[0].config.action names one of the app's declared actions",
    ])
  })
})

describe('the published schema', () => {
  const schema = JSON.parse(
    readFileSync(new URL('../../manifest.schema.json', import.meta.url), 'utf8'),
  ) as { properties: Record<string, Record<string, unknown> | undefined> }

  it('knows version 3 and the bundle fields', () => {
    expect(schema.properties.manifest?.enum).toEqual([2, 3])
    expect(schema.properties.segments?.maxItems).toBe(10)
    expect(schema.properties.emailTemplates?.maxItems).toBe(10)
    expect(schema.properties.automationTemplates?.maxItems).toBe(10)
  })
})
