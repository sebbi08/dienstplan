/**
 * Sign-in attempts per address (POST /api/auth/login and /api/auth/login-code together): at most LOGIN_RATE_MAX per
 * LOGIN_RATE_SECONDS, then 429 login_rate_limited until the oldest one is a minute old. Each attempt costs a password
 * check (about a quarter second in the thread pool), so this keeps one client from occupying the server; the lock of
 * the account (server/services/loginAttempts.ts) protects the password itself. A successful attempt is given back, so a
 * whole team signing in behind one internet connection in the morning does not hit it. Kept in memory: a restart
 * forgets it. The address is the client's as the reverse proxy reports it (X-Forwarded-For, deploy/Caddyfile).
 */
export const LOGIN_RATE_MAX = 10
export const LOGIN_RATE_SECONDS = 60
/** More addresses are not kept (the oldest go first), so a flood of addresses cannot fill the memory. */
const MAX_ADDRESSES = 10_000

const attempts = new Map<string, number[]>()

function recent(address: string, now: number): number[] {
  const since = now - LOGIN_RATE_SECONDS * 1000
  return (attempts.get(address) ?? []).filter(time => time > since)
}

/** Counts an attempt from `address`; false (and nothing counted) when it has had LOGIN_RATE_MAX in the last minute. */
export function takeLoginAttempt(address: string, now: number = Date.now()): boolean {
  const times = recent(address, now)
  if (times.length >= LOGIN_RATE_MAX) {
    attempts.set(address, times)
    return false
  }
  attempts.delete(address)
  if (attempts.size >= MAX_ADDRESSES) attempts.delete(attempts.keys().next().value!)
  attempts.set(address, [...times, now])
  return true
}

/** A successful attempt does not count against the address. */
export function returnLoginAttempt(address: string): void {
  const times = attempts.get(address)
  if (times?.length) times.pop()
}

/** For the tests. */
export function resetLoginRateLimit(): void {
  attempts.clear()
}
