/**
 * Failed sign-in attempts per address (POST /api/auth/login and /api/auth/login-code together): after LOGIN_RATE_MAX
 * failures within LOGIN_RATE_SECONDS the address gets 429 login_rate_limited until the oldest one is a minute old. Each
 * attempt costs a password check (about a quarter second in the thread pool), so this keeps one client from occupying
 * the server with guesses; the lock of the account (server/services/loginAttempts.ts) protects the password itself.
 * Only failures count: a whole Kita signs in behind one internet connection (one address) in the morning, and its
 * successful sign-ins never use up the limit. Kept in memory: a restart forgets it. The address: clientAddress.
 */
export const LOGIN_RATE_MAX = 20
export const LOGIN_RATE_SECONDS = 60
/** More addresses are not kept (the oldest go first), so a flood of addresses cannot fill the memory. */
const MAX_ADDRESSES = 10_000

const failures = new Map<string, number[]>()

function recent(address: string, now: number): number[] {
  const since = now - LOGIN_RATE_SECONDS * 1000
  return (failures.get(address) ?? []).filter(time => time > since)
}

/** Whether `address` may try to sign in: false once it has had LOGIN_RATE_MAX failures in the last minute. */
export function loginAttemptAllowed(address: string, now: number = Date.now()): boolean {
  const times = recent(address, now)
  if (times.length) failures.set(address, times)
  else failures.delete(address)
  return times.length < LOGIN_RATE_MAX
}

/** Counts a failed attempt (wrong password or code, locked account …) from `address`. */
export function countLoginFailure(address: string, now: number = Date.now()): void {
  const times = recent(address, now)
  failures.delete(address)
  if (failures.size >= MAX_ADDRESSES) failures.delete(failures.keys().next().value!)
  failures.set(address, [...times, now])
}

/** For the tests. */
export function resetLoginRateLimit(): void {
  failures.clear()
}

/**
 * The client's address, as far as it can be trusted. `trustedProxyHops` (NUXT_TRUSTED_PROXY_HOPS, docs/BETRIEB.md
 * § 35): how many reverse proxies stand in front of the app. 0 (the default, the app reached directly in the local
 * network): the connection's own address – an X-Forwarded-For header is ignored, since any client can send one. n > 0:
 * the n-th entry of X-Forwarded-For from the right, the address the outermost trusted proxy saw (each proxy appends the
 * address it got the request from; whatever the client put in front stays to the left). A header with fewer entries
 * (a request that did not pass all proxies): the connection's address.
 */
export function clientAddress(socketAddress: string | undefined, forwardedFor: string | string[] | undefined, trustedProxyHops: number): string {
  const own = socketAddress || 'unknown'
  if (!(trustedProxyHops > 0) || !forwardedFor) return own
  const entries = (Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor)
    .split(',').map(entry => entry.trim()).filter(Boolean)
  return entries.length >= trustedProxyHops ? entries[entries.length - trustedProxyHops]! : own
}
