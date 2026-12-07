import { clientParts, clientWithHeaders, type MarcaponyClient } from './client.js'
import { MarcaponyError } from './errors.js'
import { CLOCK_SKEW_SECONDS, IDENTITY_HEADER, type Identity } from './identity.js'

/** The header that carries the platform's proof for one action call. */
export const ACTION_HEADER = 'x-marcapony-action'
/**
 * How many automation steps led to this call. The handler's `ctx.mp` sends it
 * back with every request, so the platform can stop an event and an action
 * that keep causing each other.
 */
export const CHAIN_HEADER = 'x-marcapony-chain'
/**
 * The id of this action call. The handler's `ctx.mp` sends it back too, so an
 * event emitted while handling the call names the action that caused it, and
 * the owner's account map can show which action emits which event.
 */
export const CALL_HEADER = 'x-marcapony-call'

const DEFAULT_BASE_PATH = '/_actions'
const MAX_BODY_BYTES = 64 * 1024
const ACTION_NAME = /^[a-z][a-z0-9_]{0,47}$/
const CHAIN_DEPTH = /^\d{1,4}$/
const CALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const CALLERS = ['automation', 'agent', 'member'] as const

/** Who asked for the action: an automation step, the owner's agent, or a team member directly. */
export type ActionCaller = (typeof CALLERS)[number]

export interface ActionContext {
  /** The action's name, as declared in marcapony.json. */
  action: string
  caller: ActionCaller
  /**
   * The team member behind the call, verified, when a person called an action
   * of a team app; null for an automation and for every other app.
   */
  member: Identity | null
  /**
   * The app's client for the length of this call. Use it instead of your own
   * client: an event emitted through it is counted as caused by this call.
   * `ctx.mp.forRequest(ctx.request)` acts as `member` when there is one.
   */
  mp: MarcaponyClient
  /** The automation and the run that called, when an automation did. */
  automationId: string | null
  runId: string | null
  /** The call as it arrived. Its body is already read; the input is the handler's first argument. */
  request: Request
}

/** What a handler answers: the action's declared `output` values, or nothing. */
export type ActionOutput = Record<string, unknown>

// biome-ignore lint/suspicious/noConfusingVoidType: a handler may return nothing
type ActionResult = ActionOutput | void

export type ActionHandler = (
  input: Record<string, unknown>,
  ctx: ActionContext,
) => ActionResult | Promise<ActionResult>

export interface ActionsHandlerOptions {
  /** One handler per action the app declares under `actions` in marcapony.json. */
  actions: Record<string, ActionHandler>
  /** Where the handler is mounted: `actionsPath` in marcapony.json. Default `/_actions`. */
  basePath?: string
}

/**
 * Thrown by a handler to refuse a call with its own code and message, which
 * the automation's run history and an agent show:
 * `throw new ActionError('unknown_customer', 'No customer has this e-mail')`.
 */
export class ActionError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status = 400) {
    super(message)
    this.name = 'ActionError'
    this.code = code
    this.status = Number.isInteger(status) && status >= 400 && status <= 599 ? status : 400
  }
}

function answer(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

function refuse(status: number, code: string, message: string): Response {
  return answer({ error: { code, message } }, status)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/**
 * The body's bytes, read no further than the limit: `'too_large'` once it is
 * passed, null when the body cannot be read. The size is checked before the
 * token, so a caller without one cannot make the app hold more than this.
 */
async function readBody(request: Request): Promise<Uint8Array<ArrayBuffer> | 'too_large' | null> {
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return 'too_large'
  if (!request.body) return new Uint8Array(0)
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined)
        return 'too_large'
      }
      chunks.push(value)
    }
  } catch {
    return null
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/** The server's own message, without the request line the SDK puts in front for logs. */
function publicMessage(err: MarcaponyError): string {
  return err.message.replace(/^[A-Z]+ \S+ → \d+ \S+: /, '')
}

/**
 * A ready request handler for the actions an app declares, so an automation,
 * the owner's agent or a team member can ask the app to do something:
 *
 * ```ts
 * const actions = actionsHandler(mp, {
 *   actions: {
 *     add_points: async (input, ctx) => {
 *       const balance = await addPoints(String(input.customerEmail), Number(input.points))
 *       await ctx.mp.events.emit('points_added', { balance })
 *       return { balance }
 *     },
 *   },
 * })
 * app.all('/_actions/*', (c) => actions(c.req.raw))
 * ```
 *
 * The platform calls `POST <basePath>/<action>` with `{ input, caller, context }`
 * and a signed token in `x-marcapony-action`. The handler answers only a call
 * whose token the platform signed for this app, this action and exactly this
 * body, and that has not run out; anything else gets a 401 and never reaches
 * your code. The platform has checked the input against the declared types
 * before the call.
 *
 * Return the declared output values, or nothing. Throw an `ActionError` to
 * refuse with your own code. The client needs `appId` (`env.MARCAPONY_APP_ID`).
 */
export function actionsHandler(
  mp: MarcaponyClient,
  options: ActionsHandlerOptions,
): (request: Request) => Promise<Response> {
  const parts = clientParts(mp)
  if (!parts) {
    throw new Error('marcapony-sdk: actionsHandler needs the client that createClient returned.')
  }
  const appId = parts.options.appId
  if (!appId) {
    throw new Error(
      'marcapony-sdk: actionsHandler needs the app id. Pass appId: env.MARCAPONY_APP_ID to createClient.',
    )
  }
  const basePath = (options.basePath ?? DEFAULT_BASE_PATH).replace(/\/+$/, '')
  const handlers = new Map(Object.entries(options.actions))
  for (const name of handlers.keys()) {
    if (!ACTION_NAME.test(name)) {
      throw new Error(
        `marcapony-sdk: actionsHandler: "${name}" is not an action name. Use the name from marcapony.json: lower case letters, digits and underscores.`,
      )
    }
  }
  const audience = `app-action:${appId}`
  const keys = parts.keys

  /** The caller the token names, when the token is the platform's for this action and this body. */
  async function verified(
    request: Request,
    action: string,
    body: Uint8Array<ArrayBuffer>,
  ): Promise<{ caller: ActionCaller; sub: string | null } | null> {
    const claims = await keys.signedClaims(request.headers.get(ACTION_HEADER))
    if (!claims) return null
    const seconds = Math.floor(keys.now() / 1000)
    if (claims.aud !== audience) return null
    if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_SECONDS <= seconds) return null
    if (typeof claims.iat === 'number' && claims.iat > seconds + CLOCK_SKEW_SECONDS) return null
    if (claims.act !== action) return null
    if (!CALLERS.includes(claims.clr as ActionCaller)) return null
    if (typeof claims.bh !== 'string') return null
    const hash = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', body)))
    if (!safeEqual(claims.bh, hash)) return null
    // The member the call was made for, when it was made for one.
    const sub = claims.sub
    if (sub !== undefined && (typeof sub !== 'string' || sub === '')) return null
    return { caller: claims.clr as ActionCaller, sub: typeof sub === 'string' ? sub : null }
  }

  /**
   * The member the call was made for, or null when it was made for no one.
   * The action token names that member in `sub`, so the identity beside it
   * cannot be swapped for another person's. `false` when the two do not go
   * together: an identity the token does not name, a token that names a member
   * without an identity beside it, an identity that is not a member's valid
   * token, or any identity on an automation's call.
   */
  async function memberOf(
    request: Request,
    caller: ActionCaller,
    sub: string | null,
  ): Promise<Identity | null | false> {
    if (!request.headers.has(IDENTITY_HEADER)) return sub === null ? null : false
    if (caller === 'automation' || sub === null) return false
    const identity = await mp.identity(request)
    return identity?.kind === 'member' && identity.sub === sub ? identity : false
  }

  return async (request) => {
    const pathname = new URL(request.url).pathname
    if (!pathname.startsWith(`${basePath}/`)) return refuse(404, 'not_found', 'Not found')
    const action = pathname.slice(basePath.length + 1)
    if (!ACTION_NAME.test(action)) return refuse(404, 'not_found', 'Not found')
    if (request.method !== 'POST') return refuse(405, 'method_not_allowed', 'Method not allowed')

    const bytes = await readBody(request)
    if (bytes === null) return refuse(400, 'validation_failed', 'The body could not be read')
    if (bytes === 'too_large') {
      return refuse(413, 'body_too_large', 'The body is larger than 64 KB')
    }

    const proof = await verified(request, action, bytes)
    if (!proof) {
      return refuse(401, 'invalid_action_token', 'This call does not carry a valid action token')
    }
    const { caller } = proof
    const handler = handlers.get(action)
    if (!handler) return refuse(404, 'unknown_action', `This app has no action "${action}"`)

    let body: unknown
    try {
      body = JSON.parse(new TextDecoder().decode(bytes))
    } catch {
      body = null
    }
    if (!isObject(body) || !isObject(body.input)) {
      return refuse(400, 'validation_failed', 'The body must be JSON with an input object')
    }
    if (body.caller !== caller) {
      return refuse(401, 'invalid_action_token', 'The caller does not match the action token')
    }

    const member = await memberOf(request, caller, proof.sub)
    if (member === false) {
      return refuse(401, 'invalid_identity', 'The identity of this call could not be verified')
    }

    const chain = request.headers.get(CHAIN_HEADER)
    const callId = request.headers.get(CALL_HEADER)
    const context = isObject(body.context) ? body.context : {}
    const ctx: ActionContext = {
      action,
      caller,
      member,
      mp: clientWithHeaders(parts, {
        ...(chain && CHAIN_DEPTH.test(chain) ? { [CHAIN_HEADER]: chain } : {}),
        ...(callId && CALL_ID.test(callId) ? { [CALL_HEADER]: callId } : {}),
      }),
      automationId: typeof context.automationId === 'string' ? context.automationId : null,
      runId: typeof context.runId === 'string' ? context.runId : null,
      request,
    }

    try {
      const output = (await handler(body.input, ctx)) ?? {}
      if (!isObject(output)) {
        console.error(`marcapony-sdk: action "${action}" returned something other than an object`)
        return refuse(500, 'invalid_output', 'The action did not return an object')
      }
      return answer({ output })
    } catch (err) {
      if (err instanceof ActionError) return refuse(err.status, err.code, err.message)
      // A platform call the handler made failed. Answered as 502 with the
      // platform's code, so its 401 or 403 is never read as this call's own.
      if (err instanceof MarcaponyError) return refuse(502, err.code, publicMessage(err))
      console.error(err)
      return refuse(500, 'action_failed', 'The action could not be completed')
    }
  }
}
