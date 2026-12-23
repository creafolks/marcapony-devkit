import { describe, expect, it } from 'bun:test'
import {
  appPathProblem,
  CAPABILITIES,
  isCapability,
  isNotificationCategoryId,
  isSafeAppPath,
  THEME_COLOR_KEYS,
  THEME_COLORS,
} from '../host-protocol'

describe('the path rule', () => {
  it('accepts an app path with a query and a fragment', () => {
    for (const ok of [
      '/',
      '/orders',
      '/orders/o1?tab=open&next=https%3A%2F%2Fx.example%2Fy',
      '/a.b/c..d/e.',
      '/search?q=%2e%2e',
      `/${'x'.repeat(999)}`,
    ]) {
      expect(appPathProblem(ok)).toBeNull()
      expect(isSafeAppPath(ok)).toBe(true)
    }
  })

  it('refuses what could leave the app or its origin', () => {
    for (const bad of [
      '',
      'orders',
      'https://evil.example/',
      '//evil.example',
      '/a//b',
      '/a?next=https://x.example',
      '/a#//x',
      '/a/../admin',
      '/a/./b',
      '/..',
      '/a/%2e%2e/admin',
      '/a/%2E%2E/admin',
      '/a%2fb',
      '/a%5Cb',
      '/a\\b',
      '/a?x=\\',
      '/a\nb',
      '/a\u007fb',
      `/${'x'.repeat(1000)}`,
    ]) {
      expect(isSafeAppPath(bad)).toBe(false)
      expect(typeof appPathProblem(bad)).toBe('string')
    }
    expect(isSafeAppPath(42)).toBe(false)
    expect(isSafeAppPath(null)).toBe(false)
  })
})

describe('protocol constants', () => {
  it('lists the capabilities of the contract', () => {
    expect([...CAPABILITIES]).toEqual([
      'toast',
      'confirm',
      'open',
      'open-tab',
      'notifications',
      'go',
      'viewport',
    ])
    expect(isCapability('open-tab')).toBe(true)
    expect(isCapability('resize')).toBe(false)
  })

  it('covers the theme keys of the portal and the dashboard, each once', () => {
    const portal = [
      'background',
      'foreground',
      'card',
      'cardForeground',
      'primary',
      'primaryForeground',
      'secondary',
      'secondaryForeground',
      'muted',
      'mutedForeground',
      'accent',
      'accentForeground',
      'destructive',
      'destructiveForeground',
      'border',
      'input',
      'ring',
    ]
    const dashboard = [
      'primaryText',
      'popover',
      'popoverForeground',
      'success',
      'warning',
      'chart1',
    ]
    for (const key of [...portal, ...dashboard]) {
      expect(THEME_COLOR_KEYS).toContain(key as (typeof THEME_COLOR_KEYS)[number])
    }
    expect(new Set(THEME_COLOR_KEYS).size).toBe(THEME_COLORS.length)
    expect(new Set(THEME_COLORS.map(([, variable]) => variable)).size).toBe(THEME_COLORS.length)
  })

  it('checks notification category ids', () => {
    expect(isNotificationCategoryId('reward')).toBe(true)
    expect(isNotificationCategoryId('booking_reminder')).toBe(true)
    for (const bad of [
      'r',
      'Reward',
      '1reward',
      'reward-ready',
      'x'.repeat(33),
      'platform.transactional',
    ]) {
      expect(isNotificationCategoryId(bad)).toBe(false)
    }
  })

  it('imports nothing, so a host can vendor it', async () => {
    const source = await Bun.file(new URL('../host-protocol.ts', import.meta.url)).text()
    expect(source).not.toMatch(/^import /m)
  })
})
