import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { settingsProblems, settingValueProblem } from '../settings'

const label = { tr: 'Etiket', en: 'Label' }
const appearance = [
  { value: 'light', label: { tr: 'Açık' } },
  { value: 'dark', label: { tr: 'Koyu' } },
]

const one = (setting: Record<string, unknown>): string[] =>
  settingsProblems({ settings: [{ name: 'X', label, ...setting }] })

describe('settingsProblems', () => {
  it('accepts a file without settings, and the first types', () => {
    expect(settingsProblems({})).toEqual([])
    expect(
      settingsProblems({
        settings: [
          { name: 'GREETING', type: 'text', label, default: 'Merhaba' },
          { name: 'TOKEN', type: 'secret', label, required: true },
          { name: 'MODE', type: 'select', label, options: appearance, default: 'light' },
          { name: 'ON', type: 'toggle', label, default: true },
        ],
      }),
    ).toEqual([])
  })

  it('accepts the custom code input types', () => {
    expect(one({ type: 'dropdown', options: appearance })).toEqual([])
    expect(one({ type: 'radio', options: appearance, default: 'dark' })).toEqual([])
    expect(one({ type: 'checkbox', default: false })).toEqual([])
    expect(one({ type: 'checkbox', options: appearance, default: 'light,dark' })).toEqual([])
    expect(one({ type: 'image' })).toEqual([])
    expect(one({ type: 'datetime', datetimeMode: 'time', default: '09:30' })).toEqual([])
    expect(one({ type: 'icon', default: 'lucide:calendar' })).toEqual([])
  })

  it('refuses options where they do not belong or are missing', () => {
    expect(one({ type: 'radio' })).toHaveLength(1)
    expect(one({ type: 'text', options: appearance })).toHaveLength(1)
    expect(one({ type: 'checkbox', options: [{ value: 'a,b', label }] })).toHaveLength(1)
    expect(one({ type: 'checkbox', options: appearance, default: 'dark,light' })).toHaveLength(1)
    expect(one({ type: 'text', datetimeMode: 'date' })).toHaveLength(1)
  })

  it('links a setting to an account value only where the type fits', () => {
    expect(one({ type: 'text', source: 'business.name' })).toEqual([])
    expect(one({ type: 'url', source: 'business.siteUrl', sourceLocale: 'en' })).toEqual([])
    expect(one({ type: 'image', source: 'business.logo' })).toEqual([])
    expect(one({ type: 'textarea', source: 'business.summary', sourceLocale: 'tr' })).toEqual([])
    expect(one({ type: 'color', source: 'theme.primary' })).toEqual([])
    expect(one({ type: 'radio', source: 'theme.appearance', options: appearance })).toEqual([])
    expect(one({ type: 'text', source: 'theme.bodyFont' })).toEqual([])

    expect(one({ type: 'text', source: 'business.phone' })[0]).toContain('source is one of')
    expect(one({ type: 'text', source: 'theme.primary' })[0]).toContain('fits a setting of type')
    expect(one({ type: 'secret', source: 'business.name' })).toHaveLength(1)
    expect(one({ type: 'text', source: 'business.name', required: true })[0]).toContain(
      'cannot be required',
    )
    expect(one({ type: 'text', source: 'business.name', default: 'Acme' })[0]).toContain(
      'has no default',
    )
    expect(one({ type: 'text', source: 'business.name', sourceLocale: 'en' })).toHaveLength(1)
    expect(one({ type: 'text', sourceLocale: 'en' })).toHaveLength(1)
    expect(
      one({ type: 'radio', source: 'theme.appearance', options: [appearance[0]] }),
    ).toHaveLength(1)
  })

  it('refuses names the platform refuses', () => {
    expect(one({ name: 'lower', type: 'text' })).toHaveLength(1)
    expect(one({ name: 'MARCAPONY_X', type: 'text' })).toHaveLength(1)
    expect(
      settingsProblems({
        env: { TOKEN: { secret: true } },
        settings: [
          { name: 'TOKEN', type: 'secret', label },
          { name: 'TOKEN', type: 'secret', label },
        ],
      }),
    ).toHaveLength(3)
  })
})

describe('settingValueProblem', () => {
  it('checks values like the platform', () => {
    const datetime = { type: 'datetime' }
    expect(settingValueProblem(datetime, '2026-12-31T14:30')).toBeNull()
    expect(settingValueProblem(datetime, '2026-02-30T14:30')).not.toBeNull()
    expect(settingValueProblem({ type: 'image' }, 'http://example.com/a.png')).not.toBeNull()
    expect(settingValueProblem({ type: 'icon' }, 'Home')).not.toBeNull()
  })
})

describe('the published schema', () => {
  const schema = JSON.parse(
    readFileSync(new URL('../../manifest.schema.json', import.meta.url), 'utf8'),
  ) as {
    properties: {
      settings: { items: { properties: Record<string, { enum?: string[] }>; allOf: unknown[] } }
    }
  }
  const item = schema.properties.settings.items

  it('lists the new types and the sources', () => {
    expect(item.properties.type?.enum).toContain('radio')
    expect(item.properties.type?.enum).toContain('icon')
    expect(item.properties.source?.enum).toContain('theme.primary')
    expect(item.properties.datetimeMode?.enum).toEqual(['date', 'time', 'datetime'])
    expect(Object.keys(item.properties)).toContain('sourceLocale')
  })
})
