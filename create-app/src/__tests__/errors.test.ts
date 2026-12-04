import { describe, expect, it } from 'bun:test'
import { missingScopeMessage, missingScopeResponse } from '../../template/base/src/server/errors'

describe('template missing-scope answer', () => {
  it('names the scope the SDK error carries', async () => {
    const err = Object.assign(new Error('GET /availability → 403 insufficient_scope'), {
      status: 403,
      code: 'insufficient_scope',
      scope: 'availability:read',
    })
    const response = missingScopeResponse(err)
    expect(response?.status).toBe(403)
    expect(await response?.json()).toEqual({
      error:
        'This app is missing a permission (availability:read). The owner can turn it on in the panel under the app\'s "What it can do" section.',
      code: 'insufficient_scope',
      scope: 'availability:read',
    })
  })

  it('still explains itself when the scope is not named', async () => {
    const response = missingScopeResponse({ status: 403, code: 'insufficient_scope', scope: null })
    const body = (await response?.json()) as { error: string }
    expect(body.error).toBe(missingScopeMessage(null))
    expect(missingScopeMessage(null)).toBe(
      'This app is missing a permission. The owner can turn it on in the panel under the app\'s "What it can do" section.',
    )
  })

  it('leaves every other error alone', () => {
    expect(missingScopeResponse({ status: 403, code: 'permission_denied' })).toBeNull()
    expect(missingScopeResponse(new Error('boom'))).toBeNull()
    expect(missingScopeResponse(null)).toBeNull()
    expect(missingScopeResponse('insufficient_scope')).toBeNull()
  })
})
