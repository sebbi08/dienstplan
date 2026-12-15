/**
 * Security headers of every answer (Nitro route rules in nuxt.config.ts, so the app's files get them too) and the
 * HSTS header, which only an https answer may carry (server/middleware/00.securityHeaders.ts). No script CSP: only
 * `frame-ancestors`, so no page of another site can show the app in a frame. Pure data, imported by nuxt.config.ts.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': 'frame-ancestors \'none\'',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  // The camera stays allowed for the app's own pages (photo upload on the tablet); location and microphone are off.
  'Permissions-Policy': 'camera=(self), geolocation=(), microphone=()',
}

/** Strict-Transport-Security: a year, subdomains included. Only sent over https (servedOverHttps). */
export const HSTS_HEADER = 'max-age=31536000; includeSubDomains'

/**
 * Pages rendered with child data or plan data on the server: never cached (the shared tablet above all). Every JSON
 * answer under /api is never cached either (API_NO_STORE_PATH).
 */
export const NO_STORE_PAGE_PATHS: readonly string[] = ['/children', '/children/**', '/print/children/**', '/plan/**', '/print/*/*']

/** Every API answer: Cache-Control no-store. */
export const API_NO_STORE_PATH = '/api/**'

type RouteRules = Record<string, { headers: Record<string, string> }>

/**
 * The route rules of nuxt.config.ts: the security headers for every path, no-store for /api and the pages above.
 * Nitro merges every matching rule (the most specific first), so the headers add up.
 */
export function securityRouteRules(): RouteRules {
  const noStore = { headers: { 'Cache-Control': 'no-store' } }
  return {
    '/**': { headers: { ...SECURITY_HEADERS } },
    [API_NO_STORE_PATH]: noStore,
    ...Object.fromEntries(NO_STORE_PAGE_PATHS.map(path => [path, noStore])),
  }
}

/**
 * Whether the request reached the app over https: directly over TLS, or through the trusted reverse proxies
 * (NUXT_TRUSTED_PROXY_HOPS > 0, like the Caddy of the https profile), whose `X-Forwarded-Proto` says https. Without
 * trusted proxies the header is ignored – in the LAN mode over plain http no HSTS is sent, which would lock the
 * browsers out of the http address for a year.
 */
export function servedOverHttps(encrypted: boolean, forwardedProto: string | string[] | undefined, trustedProxyHops: number): boolean {
  if (encrypted) return true
  if (!(trustedProxyHops > 0) || !forwardedProto) return false
  const entries = (Array.isArray(forwardedProto) ? forwardedProto.join(',') : forwardedProto)
    .split(',').map(entry => entry.trim().toLowerCase()).filter(Boolean)
  if (!entries.length) return false
  return entries[Math.max(0, entries.length - trustedProxyHops)] === 'https'
}
