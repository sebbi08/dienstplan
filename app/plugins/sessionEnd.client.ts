import { BACKGROUND_HEADER, SESSION_END_CODES, type SessionEndCode } from '#shared/domain/loginSecurity'

/**
 * The end of a session as the server reports it (401 session_idle after an hour without activity, session_revoked after
 * „Auf allen anderen Geräten abmelden“, a password change or reset, session_expired after 30 days): the page goes to the
 * login page, which says why (?ende=…). The server already refused the request, so nothing was saved half.
 *
 * It also notes the time of the last request the person made (not the background ones, BACKGROUND_HEADER) for the
 * warning before the idle logout (app/components/IdleWarning.vue). It wraps the browser's fetch like pageFacility.client.ts.
 */
export default defineNuxtPlugin(() => {
  const lastActivity = useState<number>('last-activity', () => Date.now())
  const { clear } = useUserSession()
  const pageFacility = usePageFacility()
  const router = useRouter()
  const browserFetch = window.fetch.bind(window)
  let leaving = false

  function apiPath(input: RequestInfo | URL): string | null {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href)
    return url.origin === window.location.origin && url.pathname.startsWith('/api/') ? url.pathname : null
  }

  function isBackground(input: RequestInfo | URL, init?: RequestInit): boolean {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    return headers.get(BACKGROUND_HEADER) === '1'
  }

  async function leave(code: SessionEndCode) {
    if (leaving) return
    leaving = true
    try {
      await clear()
    }
    catch {
      // The cookie is gone on the server already.
    }
    // The next login in this tab must not send the previous account's facility (like „Abmelden“ in the layout).
    pageFacility.value = null
    await router.push({ path: '/login', query: { ende: code } })
    leaving = false
  }

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = apiPath(input)
    if (path === null) return browserFetch(input, init)
    // Only what the server counts as activity: not the session question or signing out (/api/_auth), not the handbook's
    // texts (/api/_content), not the requests a page makes by itself.
    if (!path.startsWith('/api/_') && !isBackground(input, init)) lastActivity.value = Date.now()
    const response = await browserFetch(input, init)
    if (response.status === 401 && !path.startsWith('/api/auth/login')) {
      const body = await response.clone().json().catch(() => null) as { data?: { code?: string }; statusMessage?: string } | null
      const code = body?.data?.code ?? body?.statusMessage
      if (SESSION_END_CODES.includes(code as SessionEndCode)) void leave(code as SessionEndCode)
    }
    return response
  }
})
