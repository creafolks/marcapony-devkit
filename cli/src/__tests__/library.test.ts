import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collectAssets } from '../assets'
import { bundleHashOf, libraryExclusion, libraryItemsLines, runDeployDetailed } from '../deploy'
import {
  collectLibraryFiles,
  inputsFileProblem,
  libraryItemProblems,
  type LibraryItemDeclaration,
} from '../library'

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

const packaged: LibraryItemDeclaration = {
  key: 'price-list',
  title: { tr: 'Fiyat listesi', en: 'Price list' },
  component: 'library/price-list',
  previewInputs: 'library/price-list/preview.json',
}
const written: LibraryItemDeclaration = { key: 'menu-card', title: { tr: 'Menü kartı' } }

describe('libraryItemProblems', () => {
  it('accepts a packaged and a written item', () => {
    expect(libraryItemProblems({ manifest: 3, libraryItems: [packaged, written] })).toEqual([])
    expect(libraryItemProblems({ manifest: 3 })).toEqual([])
  })

  it('needs version 3', () => {
    expect(libraryItemProblems({ manifest: 2, libraryItems: [written] })).toEqual([
      'libraryItems needs "manifest": 3',
    ])
  })

  it('checks keys, titles and the field set', () => {
    const problems = libraryItemProblems({
      manifest: 3,
      libraryItems: [
        { key: 'Price', title: { tr: 'x' } },
        { key: 'a', title: { tr: '' } },
        { key: 'a', title: { tr: 'x', de: 'y' } },
        { key: 'b', title: { tr: 'x' }, extra: true },
      ],
    })
    expect(problems).toEqual([
      'libraryItems[0].key starts with a lowercase letter and holds lowercase letters, digits and - (at most 48)',
      'libraryItems[1].title.tr is a text of 1 to 120 characters',
      'libraryItems[2].key "a" is used twice',
      'libraryItems[2].title.de is not a field; a title has "tr" and "en"',
      'libraryItems[3].extra is not a field; an item has key, title, component, previewInputs',
    ])
  })

  it('holds at most 20 items', () => {
    const items = Array.from({ length: 21 }, (_, i) => ({ key: `item-${i}`, title: { tr: 'x' } }))
    expect(libraryItemProblems({ manifest: 3, libraryItems: items })).toEqual([
      'libraryItems holds at most 20 items',
    ])
  })

  it('names the paths of the item key', () => {
    expect(
      libraryItemProblems({
        manifest: 3,
        libraryItems: [
          { key: 'a', title: { tr: 'x' }, component: 'library/b' },
          { key: 'c', title: { tr: 'x' }, component: 'library/c', previewInputs: 'preview.json' },
          { key: 'd', title: { tr: 'x' }, previewInputs: 'library/d/preview.json' },
        ],
      }),
    ).toEqual([
      'libraryItems[0].component is "library/a", the folder of the item\'s key',
      'libraryItems[1].previewInputs is "library/c/preview.json"',
      'libraryItems[2].previewInputs belongs to a packaged component; an item without component gets its preview with the version the app writes',
    ])
  })
})

describe('inputsFileProblem', () => {
  it('wants a list of inputs with unique keys and a type', () => {
    expect(inputsFileProblem([{ key: 'title', type: 'text' }])).toBeNull()
    expect(inputsFileProblem({})).toContain('is a list of inputs')
    expect(inputsFileProblem([{ key: 'title' }])).toBe('[0].type is a text')
    expect(
      inputsFileProblem([
        { key: 'a', type: 'text' },
        { key: 'a', type: 'text' },
      ]),
    ).toBe('[1].key "a" is used twice')
    const many = Array.from({ length: 51 }, (_, i) => ({ key: `k${i}`, type: 'text' }))
    expect(inputsFileProblem(many)).toBe('declares at most 50 inputs')
  })
})

describe('collectLibraryFiles', () => {
  let dir: string
  const put = (path: string, content: string | Uint8Array) => {
    const full = join(dir, path)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content)
  }
  const component = () => {
    put('library/price-list/component.jsx', 'export default () => <p>x</p>\n')
    put('library/price-list/component.css', '')
    put('library/price-list/inputs.json', JSON.stringify([{ key: 'title', type: 'text' }]))
    put('library/price-list/preview.json', JSON.stringify({ title: 'Prices' }))
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'marcapony-library-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('reads the files of packaged items only, in path order', () => {
    component()
    put('library/menu-card/component.jsx', 'not sent')
    put('library/price-list/notes.md', 'not part of the layout')
    const collected = collectLibraryFiles(dir, [packaged, written])
    expect(collected).toEqual({
      ok: true,
      files: [
        { path: 'library/price-list/component.css', content: '' },
        { path: 'library/price-list/component.jsx', content: 'export default () => <p>x</p>\n' },
        { path: 'library/price-list/inputs.json', content: '[{"key":"title","type":"text"}]' },
        { path: 'library/price-list/preview.json', content: '{"title":"Prices"}' },
      ],
    })
  })

  it('sends nothing without packaged items', () => {
    expect(collectLibraryFiles(dir, [written])).toEqual({ ok: true, files: [] })
    expect(collectLibraryFiles(dir, undefined)).toEqual({ ok: true, files: [] })
  })

  it('names missing files', () => {
    put('library/price-list/component.jsx', 'export default () => null')
    expect(collectLibraryFiles(dir, [packaged])).toEqual({
      ok: false,
      problems: [
        'library/price-list/component.css is missing',
        'library/price-list/inputs.json is missing',
        'library/price-list/preview.json is missing (named by previewInputs)',
      ],
    })
  })

  it('refuses a preview file the manifest does not name', () => {
    component()
    const { previewInputs: _preview, ...withoutPreview } = packaged
    const collected = collectLibraryFiles(dir, [withoutPreview])
    expect(collected.ok).toBe(false)
    if (!collected.ok) {
      expect(collected.problems[0]).toContain(
        'add "previewInputs": "library/price-list/preview.json"',
      )
    }
  })

  it('checks sizes, text and the JSON files', () => {
    component()
    put('library/price-list/component.jsx', 'x'.repeat(200 * 1024 + 1))
    put('library/price-list/component.css', new Uint8Array([0xff, 0xfe]))
    put('library/price-list/inputs.json', '[{"key":"title","type":"text"}')
    expect(collectLibraryFiles(dir, [packaged])).toEqual({
      ok: false,
      problems: [
        'library/price-list/component.jsx is 204801 bytes; at most 204800',
        'library/price-list/component.css is not UTF-8 text',
        'library/price-list/inputs.json is not valid JSON',
      ],
    })
  })

  it('checks the preview against the inputs and an empty component', () => {
    component()
    put('library/price-list/component.jsx', '  \n')
    put('library/price-list/preview.json', JSON.stringify({ subtitle: 'x' }))
    expect(collectLibraryFiles(dir, [packaged])).toEqual({
      ok: false,
      problems: [
        'library/price-list/component.jsx is empty',
        'library/price-list/preview.json names "subtitle", which inputs.json does not declare',
      ],
    })
  })
})

describe('bundleHashOf with library files', () => {
  it('hashes library files after the public files, in path order', () => {
    const worker = new TextEncoder().encode('export default {}')
    const asset = new TextEncoder().encode('<h1>a</h1>')
    const files = [
      { path: 'library/b/component.jsx', content: 'b' },
      { path: 'library/a/inputs.json', content: '[]' },
      { path: 'library/a/component.jsx', content: 'ş' },
    ]
    const joined = new Uint8Array([
      ...worker,
      ...asset,
      ...new TextEncoder().encode('ş'),
      ...new TextEncoder().encode('[]'),
      ...new TextEncoder().encode('b'),
    ])
    const assets = [{ content: Buffer.from(asset).toString('base64') }]
    expect(bundleHashOf(worker, assets, files)).toBe(sha256(joined))
    expect(bundleHashOf(worker, assets, [])).toBe(bundleHashOf(worker, assets))
  })
})

describe('library/ is never a public file', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'marcapony-library-assets-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('is left out when the public directory holds it', () => {
    mkdirSync(join(dir, 'library', 'a'), { recursive: true })
    writeFileSync(join(dir, 'library', 'a', 'component.jsx'), 'x')
    writeFileSync(join(dir, 'index.html'), '<h1>hi</h1>')
    expect(libraryExclusion(dir, dir)).toEqual(['library'])
    expect(libraryExclusion(dir, join(dir, 'dist'))).toEqual([])
    const assets = collectAssets(dir, [], libraryExclusion(dir, dir))
    expect(assets.map((asset) => asset.path)).toEqual(['/index.html'])
  })
})

describe('deploy with library items', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'marcapony-library-deploy-'))
    mkdirSync(join(dir, 'dist', 'server'), { recursive: true })
    mkdirSync(join(dir, 'dist', 'client'), { recursive: true })
    mkdirSync(join(dir, 'library', 'price-list'), { recursive: true })
    writeFileSync(join(dir, 'dist', 'server', 'index.js'), 'export default {}')
    writeFileSync(join(dir, 'dist', 'client', 'index.html'), '<h1>hi</h1>')
    writeFileSync(join(dir, 'library', 'price-list', 'component.jsx'), 'export default () => null')
    writeFileSync(join(dir, 'library', 'price-list', 'component.css'), '')
    writeFileSync(
      join(dir, 'library', 'price-list', 'inputs.json'),
      JSON.stringify([{ key: 'title', type: 'text', value: 'Prices' }]),
    )
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  const writeManifest = (libraryItems: unknown, extra: Record<string, unknown> = {}) =>
    writeFileSync(
      join(dir, 'marcapony.json'),
      JSON.stringify({ manifest: 3, app: 'lib-app', build: 'echo build', libraryItems, ...extra }),
    )

  type Deployed = {
    worker: { content: string }
    assets?: Array<{ path: string; content: string }>
    libraryFiles?: Array<{ path: string; content: string }>
    manifest?: { libraryItems?: unknown }
  }

  async function deploy(answer: Record<string, unknown> = {}): Promise<{
    deployed: Deployed | undefined
    hash: string | undefined
    logs: string[]
  }> {
    let deployed: Deployed | undefined
    let hash: string | undefined
    const logs: string[] = []
    const ok = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
    const impl = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url)
      if (u.endsWith('/source-head')) return ok({ data: { enabled: false } })
      if (u.endsWith('/validate')) return ok({ data: { ok: true } })
      if (u.endsWith('/source-token')) {
        return ok(
          {
            data: {
              repoName: 'app-1',
              remote: 'https://r/git/ns/app-1.git',
              branch: 'production',
              token: 'art_v1_x?expires=1',
              expiresAt: null,
            },
          },
          201,
        )
      }
      if (u.endsWith('/ext/v1/deployments')) {
        deployed = JSON.parse(String(init?.body))
        return ok(
          { data: { id: 'dep-1', status: 'live', hostname: null, error: null, ...answer } },
          201,
        )
      }
      throw new Error(`unexpected request ${u}`)
    }) as typeof fetch
    await runDeployDetailed({
      cwd: dir,
      cliEnv: 'local',
      env: { MARCAPONY_API_KEY: 'mpk_test' },
      fetchImpl: impl,
      runBuild: () => {},
      log: (line) => logs.push(line),
      pushSourceImpl: async (o) => {
        hash = o.bundleHash
        return 'c'.repeat(40)
      },
    })
    return { deployed, hash, logs }
  }

  it('sends the packaged files and hashes them into the bundle', async () => {
    writeManifest([{ key: 'price-list', title: { tr: 'Fiyat' }, component: 'library/price-list' }])
    const { deployed, hash } = await deploy()
    expect(deployed?.libraryFiles?.map((file) => file.path)).toEqual([
      'library/price-list/component.css',
      'library/price-list/component.jsx',
      'library/price-list/inputs.json',
    ])
    expect(deployed?.manifest?.libraryItems).toBeDefined()
    expect(deployed?.assets?.map((asset) => asset.path)).toEqual(['/index.html'])
    const worker = Buffer.from(deployed!.worker.content, 'base64')
    expect(hash).toBe(bundleHashOf(worker, deployed!.assets ?? [], deployed!.libraryFiles))
  })

  it('keeps library/ out of the public files of a root-serving app that packages it', async () => {
    const packaging = [
      { key: 'price-list', title: { tr: 'Fiyat' }, component: 'library/price-list' },
    ]
    writeManifest(packaging, { public: { dir: '.' } })
    const shipped = (await deploy()).deployed?.assets?.map((asset) => asset.path) ?? []
    expect(shipped).toContain('/dist/client/index.html')
    expect(shipped.some((path) => path.startsWith('/library/'))).toBe(false)
  })

  it('leaves library/ public in an app that packages no component', async () => {
    writeManifest([{ key: 'price-list', title: { tr: 'Fiyat' } }], { public: { dir: '.' } })
    const shipped = (await deploy()).deployed?.assets?.map((asset) => asset.path) ?? []
    expect(shipped).toContain('/library/price-list/component.jsx')
  })

  it('prints the items the deploy reserved, and nothing when it says nothing', async () => {
    writeManifest([{ key: 'price-list', title: { tr: 'Fiyat' } }])
    const reported = await deploy({ libraryItems: { reserved: ['price-list'], failed: null } })
    const line = reported.logs.find((entry) => entry.startsWith('Library items reserved'))
    expect(line).toStartWith('Library items reserved: price-list.')
    const silent = await deploy()
    expect(silent.logs.some((line) => line.includes('Library items'))).toBe(false)
  })

  it('sends no files for an item the app writes', async () => {
    writeManifest([{ key: 'price-list', title: { tr: 'Fiyat' } }])
    const { deployed } = await deploy()
    expect(deployed?.libraryFiles).toBeUndefined()
  })

  it('stops before the build when a file is missing', async () => {
    writeManifest([{ key: 'price-list', title: { tr: 'Fiyat' }, component: 'library/price-list' }])
    rmSync(join(dir, 'library', 'price-list', 'inputs.json'))
    await expect(deploy()).rejects.toThrow('library/price-list/inputs.json is missing')
  })

  it('stops on a manifest mistake', async () => {
    writeManifest([{ key: 'price-list', title: { tr: 'Fiyat' }, component: 'library/other' }])
    await expect(deploy()).rejects.toThrow('libraryItems[0].component is "library/price-list"')
  })
})

describe('libraryItemsLines', () => {
  it('names the reserved keys and warns on a failed reservation', () => {
    expect(libraryItemsLines({ reserved: ['price-list', 'menu'], failed: null })).toEqual([
      'Library items reserved: price-list, menu. The owner can place them now; they show on the site once the app writes a version.',
    ])
    const lines = libraryItemsLines({
      reserved: [],
      failed: { code: 'service_unavailable', message: 'try again' },
    })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toStartWith('Warning: the deploy went live')
    expect(lines[0]).toContain('service_unavailable: try again')
  })

  it('prints nothing without a report or without news', () => {
    expect(libraryItemsLines(undefined)).toEqual([])
    expect(libraryItemsLines(null)).toEqual([])
    expect(libraryItemsLines({ reserved: [], failed: null })).toEqual([])
  })
})

describe('the published schema', () => {
  const schema = JSON.parse(
    readFileSync(new URL('../../manifest.schema.json', import.meta.url), 'utf8'),
  ) as {
    properties: Record<string, Record<string, unknown> | undefined>
    $defs: Record<string, { required?: string[]; properties?: Record<string, unknown> }>
  }

  it('knows libraryItems', () => {
    expect(schema.properties.libraryItems?.maxItems).toBe(20)
    expect(schema.$defs.libraryItem?.required).toEqual(['key', 'title'])
    expect(Object.keys(schema.$defs.libraryItem?.properties ?? {}).sort()).toEqual([
      'component',
      'key',
      'previewInputs',
      'title',
    ])
  })
})
