import { describe, expect, it } from 'bun:test'
import {
  ConflictError,
  createClient,
  type IncompatibleInput,
  IncompatibleInputsError,
  LibraryCompileError,
  type LibraryItemWrite,
  NotFoundError,
  PackageItemError,
  RateLimitError,
  ValidationError,
  type WriteLibraryItemInput,
  type WriteResult,
} from '../index'

const BASE = 'https://api.test/ext/v1'

interface Seen {
  method: string
  url: string
  headers: Record<string, string>
  body: unknown
}

type Answer = { status?: number; body: unknown; headers?: Record<string, string> }

function client(answers: Answer[]) {
  const seen: Seen[] = []
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({
      method: init?.method ?? 'GET',
      url: String(url),
      headers: init?.headers as Record<string, string>,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    })
    const answer = answers.shift() ?? { body: { data: {} } }
    return new Response(JSON.stringify(answer.body), {
      status: answer.status ?? 200,
      headers: answer.headers,
    })
  }) as typeof globalThis.fetch
  const mp = createClient({ apiKey: 'mpk_x', baseUrl: BASE, fetch: fetchImpl, maxRetries: 0 })
  return { seen, mp }
}

const input: WriteLibraryItemInput = {
  sourceJsx: 'export default function PriceList({ title }) { return <h2>{title}</h2> }',
  sourceCss: 'h2 { margin: 0 }',
  inputs: [{ key: 'title', type: 'text', label: 'Title', value: 'Prices' }],
  previewInputs: { title: 'Our prices' },
}

const written: LibraryItemWrite = {
  id: 'item-1',
  key: 'price-list',
  version: 3,
  state: 'ready',
  unchanged: false,
  sectionsUpdated: 2,
  failedPlacements: [],
}

const failure = (status: number, code: string, details?: Record<string, unknown>): Answer => ({
  status,
  body: { error: { code, message: code, ...(details ? { details } : {}) } },
})

async function caught(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
  } catch (error) {
    return error
  }
  throw new Error('expected the call to throw')
}

describe('libraryItems.write', () => {
  it('sends the version as the platform reads it and answers the write', async () => {
    const { seen, mp } = client([{ body: { data: written } }])
    const result = await mp.libraryItems.write('price-list', input, { idempotencyKey: 'v3' })
    expect(result).toEqual(written)
    expect(seen[0]).toMatchObject({
      method: 'PUT',
      url: `${BASE}/library-items/price-list`,
      body: {
        sourceJsx: input.sourceJsx,
        sourceCss: input.sourceCss,
        inputs: input.inputs,
        previewInputs: input.previewInputs,
      },
    })
    expect(seen[0]?.headers['Idempotency-Key']).toBe('v3')
  })

  it('encodes the key as one path segment', async () => {
    const { seen, mp } = client([{ body: { data: written } }])
    await mp.libraryItems.write('a/b', input)
    expect(seen[0]?.url).toBe(`${BASE}/library-items/a%2Fb`)
  })

  it('narrows a test-mode echo', async () => {
    const { mp } = client([
      {
        body: {
          data: {
            ...input,
            id: 'price-list',
            createdAt: 't',
            updatedAt: 't',
            simulated: true,
          },
        },
      },
    ])
    const result: WriteResult<LibraryItemWrite> = await mp.libraryItems.write('price-list', input)
    expect(result.simulated).toBe(true)
  })

  it('answers a real write in test mode with testMode', async () => {
    const { mp } = client([{ body: { data: { ...written, testMode: true } } }])
    const result = await mp.libraryItems.write('price-list', input)
    expect(result.simulated).toBeUndefined()
    if (!result.simulated) expect(result.testMode).toBe(true)
  })

  it('raises a failed compile with its diagnostics', async () => {
    const { mp } = client([
      failure(422, 'compile_failed', {
        compile: 'Unexpected token',
        diagnostics: [{ line: 1, message: 'Unexpected token' }],
      }),
    ])
    const error = await caught(() => mp.libraryItems.write('price-list', input))
    expect(error).toBeInstanceOf(LibraryCompileError)
    expect(error).toBeInstanceOf(ValidationError)
    const compile = error as LibraryCompileError
    expect(compile.status).toBe(422)
    expect(compile.diagnostics.compile).toBe('Unexpected token')
    expect(compile.details?.diagnostics).toEqual([{ line: 1, message: 'Unexpected token' }])
  })

  it('raises incompatible inputs with the inputs that placed sections fill', async () => {
    const incompatible: IncompatibleInput[] = [
      { sectionId: 's1', input: 'title', reason: 'removed' },
    ]
    const { mp } = client([failure(422, 'incompatible_inputs', { incompatible })])
    const error = await caught(() => mp.libraryItems.write('price-list', input))
    expect(error).toBeInstanceOf(IncompatibleInputsError)
    expect((error as IncompatibleInputsError).diagnostics.incompatible).toEqual(incompatible)
  })

  it('keeps the lint finding on a validation error', async () => {
    const { mp } = client([failure(422, 'validation_failed', { lint: 'eval is not allowed' })])
    const error = await caught(() => mp.libraryItems.write('price-list', input))
    expect(error).toBeInstanceOf(ValidationError)
    expect(error).not.toBeInstanceOf(LibraryCompileError)
    expect((error as ValidationError).details).toEqual({ lint: 'eval is not allowed' })
  })

  it('raises a packaged item as a conflict', async () => {
    const { mp } = client([failure(409, 'package_item')])
    const error = await caught(() => mp.libraryItems.write('price-list', input))
    expect(error).toBeInstanceOf(PackageItemError)
    expect(error).toBeInstanceOf(ConflictError)
    expect((error as PackageItemError).details).toBeNull()
  })

  it('raises an unknown key and the hourly limit', async () => {
    const missing = client([failure(404, 'not_found')])
    expect(await caught(() => missing.mp.libraryItems.write('nope', input))).toBeInstanceOf(
      NotFoundError,
    )

    const limited = client([
      { ...failure(429, 'rate_limited', { retryAfter: 1800 }), headers: { 'Retry-After': '1800' } },
    ])
    const error = await caught(() => limited.mp.libraryItems.write('price-list', input))
    expect(error).toBeInstanceOf(RateLimitError)
    expect((error as RateLimitError).retryAfter).toBe(1800)
    expect((error as RateLimitError).details).toEqual({ retryAfter: 1800 })
  })
})
