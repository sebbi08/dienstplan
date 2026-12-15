import { fileURLToPath } from 'node:url'
import { securityRouteRules } from './server/lib/securityHeaders'

export default defineNuxtConfig({
  compatibilityDate: '2026-09-30',
  modules: ['@nuxt/ui', 'nuxt-auth-utils'],
  css: ['~/assets/css/main.css'],
  ui: { fonts: false, colorMode: false },
  devtools: { enabled: false },
  app: {
    head: { htmlAttrs: { lang: 'de' }, title: 'Dienstplan' },
  },
  // Every answer carries the security headers (frame-ancestors, X-Frame-Options, Referrer-Policy, nosniff,
  // Permissions-Policy; HSTS only over https in server/middleware/securityHeaders.ts). No answer of the API stays in the
  // browser cache (child data on the shared tablet above all), nor do the pages rendered with child or plan data on the
  // server (server/lib/securityHeaders.ts).
  routeRules: securityRouteRules(),
  // Icons come only from the app itself (the installed lucide set), never from the Iconify API on the internet.
  icon: { fallbackToApi: false },
  nitro: {
    // server/lib/pdfText.ts reads uploaded PDFs with pdf.js in a worker thread that loads these two files by path
    // (createRequire), which the file tracing cannot see: copy them into .output/server/node_modules explicitly. Absolute
    // paths: newer nitro versions resolve bare entries against the project root, not node_modules.
    externals: {
      traceInclude: ['pdf.mjs', 'pdf.worker.mjs'].map(file =>
        fileURLToPath(new URL(`./node_modules/pdfjs-dist/legacy/build/${file}`, import.meta.url))),
    },
    hooks: {
      // Nitro types every $fetch/useFetch by matching the URL against all API routes at the type level. Past ~310 routes
      // that matching exceeds TypeScript's instantiation limit (TS2589) and the failure spreads as implicit `any` across
      // the app. Every call here names its response type explicitly ($fetch<T>, useFetch<T>), which takes precedence
      // over the route inference anyway, so the generated route table is left empty. Type generation only, no runtime effect.
      'types:extend'(types) {
        for (const route of Object.keys(types.routes)) delete types.routes[route]
      },
    },
  },
  runtimeConfig: {
    // How many reverse proxies stand in front of the app (NUXT_TRUSTED_PROXY_HOPS): 1 behind the Caddy of the https
    // profile, 0 (X-Forwarded-For ignored) when the app is reached directly. See server/lib/loginRateLimit.ts.
    trustedProxyHops: 0,
    // The session cookie is sealed with a secret derived from Nuxt's appSecret, set at runtime via NUXT_APP_SECRET.
    session: {
      // About the browser cookie cap, so the shared tablet stays logged in; normal accounts get 30 days
      // at login and are checked server-side in requireUser (USER_SESSION_DAYS).
      maxAge: 60 * 60 * 24 * 400,
      cookie: { secure: true },
    },
  },
})
