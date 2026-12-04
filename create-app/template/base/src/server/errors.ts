/**
 * What the visitor sees when the app key lacks a scope a call needs. The
 * platform answers 403 `insufficient_scope`, and the SDK names the scope on
 * the error; this turns it into a sentence the owner can act on instead of a
 * bare 403 or a 500.
 */
export function missingScopeMessage(scope: string | null): string {
  const named = scope ? ` (${scope})` : ''
  return `This app is missing a permission${named}. The owner can turn it on in the panel under the app's "What it can do" section.`
}

/**
 * The 403 answer for a missing scope, or null for any other error. Reads the
 * error's fields instead of `instanceof`, so it holds even when two copies of
 * the SDK end up in the bundle.
 */
export function missingScopeResponse(err: unknown): Response | null {
  if (typeof err !== 'object' || err === null) return null
  const { code, scope } = err as { code?: unknown; scope?: unknown }
  if (code !== 'insufficient_scope') return null
  const name = typeof scope === 'string' && scope ? scope : null
  return Response.json(
    { error: missingScopeMessage(name), code: 'insufficient_scope', scope: name },
    { status: 403 },
  )
}
