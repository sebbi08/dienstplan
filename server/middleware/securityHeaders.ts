import type { TLSSocket } from 'node:tls'
import { HSTS_HEADER, servedOverHttps } from '../lib/securityHeaders'

/**
 * Strict-Transport-Security on every answer that went out over https (server/lib/securityHeaders.ts servedOverHttps);
 * never in the LAN mode over plain http. The other security headers come from the route rules (nuxt.config.ts).
 */
export default defineEventHandler((event) => {
  const req = event.node?.req
  if (!req) return
  const hops = Number(useRuntimeConfig(event).trustedProxyHops) || 0
  if (servedOverHttps(Boolean((req.socket as TLSSocket | undefined)?.encrypted), req.headers['x-forwarded-proto'], hops)) {
    setResponseHeader(event, 'Strict-Transport-Security', HSTS_HEADER)
  }
})
