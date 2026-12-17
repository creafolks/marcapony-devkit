import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Business library items of a version 3 `marcapony.json`: components the app
 * contributes to the account's business library. The owner places one on a
 * page like any library item.
 *
 * An item either ships its component with the app (`component`, for a
 * Marcapony listing) or is written per account by the app's server through
 * `mp.libraryItems.write()` (no `component`). A packaged component lives in
 * the project, never in the public files:
 *
 *   library/<key>/component.jsx   the component (required)
 *   library/<key>/component.css   its styles (required, may be empty)
 *   library/<key>/inputs.json     its typed inputs (required)
 *   library/<key>/preview.json    input values for the library thumbnail (with `previewInputs`)
 *
 * The checks here catch the common mistakes before the build. The platform
 * checks everything again at deploy, and lints and compiles each version when
 * it reaches an account.
 */

export interface LocalizedTitle {
  tr: string
  en?: string
}

export interface LibraryItemDeclaration {
  /** Lowercase letters, digits and `-`, starting with a letter; at most 48 characters. */
  key: string
  title: LocalizedTitle
  /** `library/<key>`: the app ships the component. Leave it out when the app writes the item per account. */
  component?: string
  /** `library/<key>/preview.json`: input values for the thumbnail. Only with `component`. */
  previewInputs?: string
}

/** One file of a packaged component, as the deploy sends it: the path and the UTF-8 text. */
export interface LibraryFilePayload {
  path: string
  content: string
}

export const LIBRARY_DIR = 'library'
export const MAX_LIBRARY_ITEMS = 20
export const MAX_LIBRARY_ITEM_INPUTS = 50

export const LIBRARY_FILE_NAMES = [
  'component.jsx',
  'component.css',
  'inputs.json',
  'preview.json',
] as const
export type LibraryFileName = (typeof LIBRARY_FILE_NAMES)[number]

/** Bytes per file, the platform's caps. */
export const LIBRARY_FILE_MAX_BYTES: Record<LibraryFileName, number> = {
  'component.jsx': 200 * 1024,
  'component.css': 100 * 1024,
  'inputs.json': 100 * 1024,
  'preview.json': 100 * 1024,
}

const KEY = /^[a-z][a-z0-9-]{0,47}$/
const ITEM_FIELDS = ['key', 'title', 'component', 'previewInputs']
const TITLE_MAX = 120

export function libraryComponentPath(key: string): string {
  return `${LIBRARY_DIR}/${key}`
}

export function libraryPreviewPath(key: string): string {
  return `${LIBRARY_DIR}/${key}/preview.json`
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function titleProblem(value: unknown, at: string): string | null {
  if (!isObject(value)) return `${at} is { "tr": "…", "en": "…" }`
  const extra = Object.keys(value).find((name) => name !== 'tr' && name !== 'en')
  if (extra !== undefined) return `${at}.${extra} is not a field; a title has "tr" and "en"`
  for (const locale of ['tr', 'en'] as const) {
    const text = value[locale]
    if (text === undefined && locale === 'en') continue
    if (typeof text !== 'string' || text.trim().length === 0) {
      return `${at}.${locale} is a text of 1 to ${TITLE_MAX} characters`
    }
    if (text.trim().length > TITLE_MAX) return `${at}.${locale} is at most ${TITLE_MAX} characters`
  }
  return null
}

/**
 * What is wrong with the `libraryItems` a file states, one line per problem;
 * empty when it is valid or absent.
 */
export function libraryItemProblems(config: {
  manifest?: unknown
  libraryItems?: unknown
}): string[] {
  const items = config.libraryItems
  if (items === undefined) return []
  if (config.manifest !== 3) return ['libraryItems needs "manifest": 3']
  if (!Array.isArray(items)) return ['libraryItems is a list']
  const problems: string[] = []
  if (items.length > MAX_LIBRARY_ITEMS) {
    problems.push(`libraryItems holds at most ${MAX_LIBRARY_ITEMS} items`)
  }
  const seen = new Set<string>()
  items.forEach((item, index) => {
    const at = `libraryItems[${index}]`
    if (!isObject(item)) {
      problems.push(`${at} is an object`)
      return
    }
    for (const name of Object.keys(item)) {
      if (!ITEM_FIELDS.includes(name)) {
        problems.push(`${at}.${name} is not a field; an item has ${ITEM_FIELDS.join(', ')}`)
      }
    }
    const key = item.key
    const validKey = typeof key === 'string' && KEY.test(key)
    if (!validKey) {
      problems.push(
        `${at}.key starts with a lowercase letter and holds lowercase letters, digits and - (at most 48)`,
      )
    } else if (seen.has(key)) {
      problems.push(`${at}.key "${key}" is used twice`)
    } else {
      seen.add(key)
    }
    const title = titleProblem(item.title, `${at}.title`)
    if (title) problems.push(title)
    if (item.component !== undefined) {
      if (typeof item.component !== 'string') {
        problems.push(`${at}.component is a path`)
      } else if (validKey && item.component !== libraryComponentPath(key)) {
        problems.push(
          `${at}.component is "${libraryComponentPath(key)}", the folder of the item's key`,
        )
      }
    }
    if (item.previewInputs !== undefined) {
      if (item.component === undefined) {
        problems.push(
          `${at}.previewInputs belongs to a packaged component; an item without component gets its preview with the version the app writes`,
        )
      } else if (typeof item.previewInputs !== 'string') {
        problems.push(`${at}.previewInputs is a path`)
      } else if (validKey && item.previewInputs !== libraryPreviewPath(key)) {
        problems.push(`${at}.previewInputs is "${libraryPreviewPath(key)}"`)
      }
    }
  })
  return problems
}

const utf8 = new TextDecoder('utf-8', { fatal: true })

function decodeText(bytes: Uint8Array): string | null {
  try {
    return utf8.decode(bytes)
  } catch {
    return null
  }
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false }
  }
}

/**
 * What is wrong with an `inputs.json`, or null. Only the shape the CLI can
 * judge: a list of at most 50 inputs, each with a unique `key` and a `type`.
 * The platform checks every input type and its fields at deploy.
 */
export function inputsFileProblem(value: unknown): string | null {
  if (!Array.isArray(value)) return 'is a list of inputs: [{ "key": "…", "type": "…" }]'
  if (value.length > MAX_LIBRARY_ITEM_INPUTS) {
    return `declares at most ${MAX_LIBRARY_ITEM_INPUTS} inputs`
  }
  const seen = new Set<string>()
  for (let index = 0; index < value.length; index++) {
    const input = value[index]
    if (!isObject(input)) return `[${index}] is an object`
    if (typeof input.key !== 'string' || input.key.length === 0) {
      return `[${index}].key is a text`
    }
    if (typeof input.type !== 'string' || input.type.length === 0) {
      return `[${index}].type is a text`
    }
    if (seen.has(input.key)) return `[${index}].key "${input.key}" is used twice`
    seen.add(input.key)
  }
  return null
}

/** The keys an `inputs.json` declares, once it passed `inputsFileProblem`. */
function inputKeysOf(value: unknown): Set<string> {
  return new Set((value as Array<{ key: string }>).map((input) => input.key))
}

/** Paths in the order the platform hashes them: ascending, as JavaScript strings. */
export function sortLibraryFiles<T extends { path: string }>(files: readonly T[]): T[] {
  return [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

export type LibraryCollection =
  | { ok: true; files: LibraryFilePayload[] }
  | { ok: false; problems: string[] }

/**
 * Read the packaged components of the manifest's items from `library/<key>/`
 * and check them as the platform will: every required file is there, under
 * its cap, UTF-8 text, the JSX is not empty, `inputs.json` and `preview.json`
 * parse, and `preview.json` names only declared inputs. Items without
 * `component` send nothing. Answers the files in hash order.
 *
 * Call it after `libraryItemProblems` found nothing.
 */
export function collectLibraryFiles(
  cwd: string,
  items: readonly LibraryItemDeclaration[] | undefined,
): LibraryCollection {
  const files: LibraryFilePayload[] = []
  const problems: string[] = []
  for (const item of items ?? []) {
    if (item.component === undefined) continue
    const folder = libraryComponentPath(item.key)
    const texts = new Map<LibraryFileName, string>()
    for (const name of LIBRARY_FILE_NAMES) {
      const path = `${folder}/${name}`
      const full = join(cwd, path)
      const present = existsSync(full) && statSync(full).isFile()
      if (name === 'preview.json') {
        if (item.previewInputs === undefined) {
          if (present) {
            problems.push(
              `${path} is there but libraryItems does not name it; add "previewInputs": "${libraryPreviewPath(item.key)}" or remove the file`,
            )
          }
          continue
        }
        if (!present) {
          problems.push(`${path} is missing (named by previewInputs)`)
          continue
        }
      } else if (!present) {
        problems.push(`${path} is missing`)
        continue
      }
      const size = statSync(full).size
      const max = LIBRARY_FILE_MAX_BYTES[name]
      if (size > max) {
        problems.push(`${path} is ${size} bytes; at most ${max}`)
        continue
      }
      const text = decodeText(readFileSync(full))
      if (text === null) {
        problems.push(`${path} is not UTF-8 text`)
        continue
      }
      texts.set(name, text)
      files.push({ path, content: text })
    }

    const jsx = texts.get('component.jsx')
    if (jsx !== undefined && jsx.trim().length === 0)
      problems.push(`${folder}/component.jsx is empty`)

    const inputsText = texts.get('inputs.json')
    let inputKeys: Set<string> | null = null
    if (inputsText !== undefined) {
      const parsed = parseJson(inputsText)
      if (!parsed.ok) {
        problems.push(`${folder}/inputs.json is not valid JSON`)
      } else {
        const problem = inputsFileProblem(parsed.value)
        if (problem) problems.push(`${folder}/inputs.json ${problem}`)
        else inputKeys = inputKeysOf(parsed.value)
      }
    }

    const previewText = texts.get('preview.json')
    if (previewText !== undefined) {
      const parsed = parseJson(previewText)
      if (!parsed.ok) {
        problems.push(`${folder}/preview.json is not valid JSON`)
      } else if (!isObject(parsed.value)) {
        problems.push(`${folder}/preview.json is an object of input keys and values`)
      } else if (inputKeys) {
        const declared = inputKeys
        const unknown = Object.keys(parsed.value).find((name) => !declared.has(name))
        if (unknown !== undefined) {
          problems.push(
            `${folder}/preview.json names "${unknown}", which inputs.json does not declare`,
          )
        }
      }
    }
  }
  if (problems.length > 0) return { ok: false, problems }
  return { ok: true, files: sortLibraryFiles(files) }
}
