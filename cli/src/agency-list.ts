import { createHash } from 'node:crypto'
import { CliError, EXIT } from './api.js'

/**
 * The list `marcapony agency clients create --file` reads: one client per
 * line, comma or semicolon separated (a Turkish Excel writes semicolons),
 * with a header line.
 */
export interface ClientRow {
  line: number
  domain: string
  name: string
  /** The package's slug or name, as written. */
  package: string | null
  period: 'monthly' | 'yearly'
  /** The first one is the site's default language. */
  locales: string[]
}

const REQUIRED = ['domain', 'name', 'locales'] as const
const COLUMNS = new Set<string>([...REQUIRED, 'package', 'period'])
const MAX_ROWS = 200

/** Quoted fields, doubled quotes and line breaks inside quotes; the line each record starts on. */
function records(text: string, separator: string): Array<{ line: number; fields: string[] }> {
  const result: Array<{ line: number; fields: string[] }> = []
  let fields: string[] = []
  let field = ''
  let quoted = false
  let line = 1
  let start = 1
  const end = () => {
    fields.push(field.trim())
    if (fields.some((value) => value !== '')) result.push({ line: start, fields })
    fields = []
    field = ''
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (char === '\n') line++
    if (quoted) {
      if (char !== '"') field += char
      else if (text[i + 1] === '"') field += text[++i]
      else quoted = false
    } else if (char === '"' && field.trim() === '') {
      field = ''
      quoted = true
    } else if (char === separator) {
      fields.push(field.trim())
      field = ''
    } else if (char === '\n') {
      end()
      start = line
    } else if (char !== '\r') field += char
  }
  if (quoted) {
    throw new CliError(`Line ${start}: a quote is not closed`, { exitCode: EXIT.failed })
  }
  end()
  return result
}

/** Reads the whole list and reports every wrong line at once: nothing runs on half a list. */
export function parseClientList(source: string): ClientRow[] {
  const text = source.replace(/^\uFEFF/, '')
  const firstLine = text.split('\n', 1)[0] ?? ''
  const separator = firstLine.includes(';') ? ';' : ','
  const [header, ...lines] = records(text, separator)
  const columns = (header?.fields ?? []).map((name) => name.toLowerCase())

  const problems: string[] = []
  for (const name of REQUIRED) {
    if (!columns.includes(name)) problems.push(`The column "${name}" is missing`)
  }
  for (const [index, name] of columns.entries()) {
    if (!COLUMNS.has(name)) problems.push(`Unknown column "${name}"`)
    if (columns.indexOf(name) !== index) problems.push(`The column "${name}" appears twice`)
  }
  if (problems.length === 0 && lines.length === 0) problems.push('The list has no rows')
  if (lines.length > MAX_ROWS) problems.push(`The list has more than ${MAX_ROWS} rows`)
  if (problems.length > 0) fail(problems)

  const rows: ClientRow[] = []
  const seen = new Map<string, number>()
  for (const { line, fields } of lines) {
    const value = (name: string) => fields[columns.indexOf(name)] ?? ''
    const problem = (message: string) => problems.push(`Line ${line}: ${message}`)
    if (fields.length > columns.length) problem('more values than columns')

    const domain = value('domain').toLowerCase()
    if (!/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]+$/.test(domain)) {
      problem(`"${value('domain')}" is not a domain (write it without https:// and www)`)
    } else if (seen.has(domain)) {
      problem(`${domain} is already on line ${seen.get(domain)}`)
    } else seen.set(domain, line)

    const name = value('name')
    if (name.length < 3 || name.length > 120) problem('the name needs 3 to 120 characters')

    const period = value('period').toLowerCase() || 'monthly'
    if (period !== 'monthly' && period !== 'yearly') {
      problem(`the period is "monthly" or "yearly", not "${value('period')}"`)
    }
    if (value('period') && !value('package')) problem('a period needs a package')

    const locales = value('locales')
      .toLowerCase()
      .split('|')
      .map((code) => code.trim())
      .filter(Boolean)
    if (locales.length === 0 || locales.some((code) => !/^[a-z]{2}(-[a-z]{2})?$/.test(code))) {
      problem('write the languages like "tr" or "tr|en", the default first')
    } else if (new Set(locales).size !== locales.length) problem('a language appears twice')

    rows.push({
      line,
      domain,
      name,
      package: value('package') || null,
      period: period === 'yearly' ? 'yearly' : 'monthly',
      locales,
    })
  }
  if (problems.length > 0) fail(problems)
  return rows
}

function fail(problems: string[]): never {
  throw new CliError(['The list cannot be used:', ...problems.map((p) => `  ${p}`)].join('\n'), {
    exitCode: EXIT.failed,
  })
}

/**
 * The same agency and domain always give the same key, so the platform
 * answers a repeated row with the account it already opened. A UUID in the
 * version 8 layout (custom, from a hash).
 */
export function clientKey(agencyId: string, domain: string): string {
  const hash = createHash('sha256').update(`marcapony-agency-client:${agencyId}:${domain}`).digest()
  hash[6] = (hash[6]! & 0x0f) | 0x80
  hash[8] = (hash[8]! & 0x3f) | 0x80
  const hex = hash.toString('hex')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-')
}
