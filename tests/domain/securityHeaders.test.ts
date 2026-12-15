import { readdirSync, readFileSync } from 'node:fs'
import { defu } from 'defu'
import { createRouter as createRadixRouter, toRouteMatcher } from 'radix3'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  HSTS_HEADER, SECURITY_HEADERS, securityRouteRules, servedOverHttps,
} from '../../server/lib/securityHeaders'

interface NuxtConfigShape {
  routeRules: Record<string, { headers?: Record<string, string> }>
  icon?: { fallbackToApi?: unknown }
}

let config: NuxtConfigShape

beforeAll(async () => {
  vi.stubGlobal('defineNuxtConfig', (value: NuxtConfigShape) => value)
  config = (await import('../../nuxt.config')).default as unknown as NuxtConfigShape
  vi.unstubAllGlobals()
})

/** The headers Nitro sets for a path: every matching route rule, merged like nitropack's getRouteRulesForPath. */
function headersFor(path: string): Record<string, string> {
  const matcher = toRouteMatcher(createRadixRouter({ routes: config.routeRules }))
  const rules = defu({}, ...matcher.matchAll(path).reverse()) as { headers?: Record<string, string> }
  return rules.headers ?? {}
}

describe('security headers (nuxt.config.ts route rules)', () => {
  it('uses the shared route rules', () => {
    expect(config.routeRules).toEqual(securityRouteRules())
  })

  it.each(['/', '/login', '/terminal', '/api/children', '/api/privacy-notice', '/api/plan/week/2026-12-14', '/_nuxt/entry.js', '/children/5'])(
    'sends the security headers on %s',
    (path) => {
      const headers = headersFor(path)
      expect(headers['Content-Security-Policy']).toBe('frame-ancestors \'none\'')
      expect(headers['X-Frame-Options']).toBe('DENY')
      expect(headers['Referrer-Policy']).toBe('no-referrer')
      expect(headers['X-Content-Type-Options']).toBe('nosniff')
      expect(headers['Permissions-Policy']).toBe('camera=(self), geolocation=(), microphone=()')
      expect(headers['Strict-Transport-Security']).toBeUndefined()
    },
  )

  it('keeps the camera for the app itself and adds no script CSP', () => {
    expect(SECURITY_HEADERS['Permissions-Policy']).toContain('camera=(self)')
    expect(SECURITY_HEADERS['Content-Security-Policy']).not.toMatch(/script-src|default-src/)
  })

  it.each([
    '/api/children', '/api/children/3', '/api/privacy-notice', '/api/me', '/api/employees/4/documents', '/api/settings/retention',
    '/api/a/b/c/d', '/api/_nuxt_icon/lucide.json',
  ])('never caches the API answer %s', (path) => {
    expect(headersFor(path)['Cache-Control']).toBe('no-store')
  })

  it.each(['/children', '/children/7', '/print/children/7', '/plan/2026-12-14', '/print/plan/2026-12'])(
    'keeps no-store on the page %s',
    (path) => {
      expect(headersFor(path)['Cache-Control']).toBe('no-store')
    },
  )

  it('leaves other pages and the app files to the default caching', () => {
    expect(headersFor('/login')['Cache-Control']).toBeUndefined()
    expect(headersFor('/_nuxt/entry.js')['Cache-Control']).toBeUndefined()
  })

  it('loads icons only from the app itself', () => {
    expect(config.icon?.fallbackToApi).toBe(false)
  })
})

describe('HSTS only over https', () => {
  it('is a year with subdomains', () => {
    expect(HSTS_HEADER).toBe('max-age=31536000; includeSubDomains')
  })

  it('is sent over a direct TLS connection', () => {
    expect(servedOverHttps(true, undefined, 0)).toBe(true)
  })

  it('is not sent in the LAN mode over plain http, whatever a client claims', () => {
    expect(servedOverHttps(false, undefined, 0)).toBe(false)
    expect(servedOverHttps(false, 'https', 0)).toBe(false)
  })

  it('follows X-Forwarded-Proto of the trusted proxy', () => {
    expect(servedOverHttps(false, 'https', 1)).toBe(true)
    expect(servedOverHttps(false, 'http', 1)).toBe(false)
    expect(servedOverHttps(false, 'HTTPS', 1)).toBe(true)
    expect(servedOverHttps(false, 'http, https', 1)).toBe(true)
    expect(servedOverHttps(false, 'https, http', 1)).toBe(false)
    expect(servedOverHttps(false, ['https'], 1)).toBe(true)
    expect(servedOverHttps(false, '', 1)).toBe(false)
  })

  it('is set by a server middleware from the runtime config', () => {
    const source = readFileSync('server/middleware/00.securityHeaders.ts', 'utf8').replace(/\r\n/g, '\n')
    expect(source).toContain('trustedProxyHops')
    expect(source).toContain('Strict-Transport-Security')
    // First of the middleware (by file name): a refused answer of another one carries HSTS too.
    expect(readdirSync('server/middleware').sort()[0]).toBe('00.securityHeaders.ts')
  })
})
