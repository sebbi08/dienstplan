import { ACTIVITY_WRITE_SECONDS, IDLE_LOGOUT_MINUTES, type SessionEndCode } from '../../shared/domain/loginSecurity'
import type { Role, SessionUser } from '../../shared/types/api'

/** Normal accounts must log in again after this many days; the shared tablet stays logged in as long as the cookie lives. */
export const USER_SESSION_DAYS = 30
export const USER_SESSION_SECONDS = USER_SESSION_DAYS * 24 * 60 * 60

/** True when a session of a non-tablet user is older than USER_SESSION_DAYS or carries no valid login time. */
export function sessionExpired(role: Role, loggedInAt: string | undefined, now: Date = new Date()): boolean {
  if (role === 'terminal') return false
  const loggedIn = loggedInAt ? Date.parse(loggedInAt) : Number.NaN
  if (Number.isNaN(loggedIn)) return true
  return now.getTime() - loggedIn > USER_SESSION_SECONDS * 1000
}

/** What the session cookie holds besides the user (see shared/types/auth.d.ts). */
export interface SessionTimes {
  loggedInAt?: string
  lastActiveAt?: string
  sessionVersion?: number
}

/** The person's last activity: the stored one, for a session from before it was stored the sign-in. */
function lastActive(session: SessionTimes): number {
  const at = Date.parse(session.lastActiveAt ?? session.loggedInAt ?? '')
  return Number.isNaN(at) ? Number.NaN : at
}

/**
 * Whether an account that sees child or personnel records (user.idleLogout, shared/domain/loginSecurity.ts) has been
 * inactive for more than IDLE_LOGOUT_MINUTES. Other accounts and the tablet: never.
 */
export function sessionIdle(user: Pick<SessionUser, 'idleLogout'>, session: SessionTimes, now: Date = new Date()): boolean {
  if (!user.idleLogout) return false
  const at = lastActive(session)
  return Number.isNaN(at) || now.getTime() - at > IDLE_LOGOUT_MINUTES * 60_000
}

/**
 * Why the session is over, null while it holds: 'session_expired' (30 days, or no login time), 'session_revoked' (the
 * account's session version rose since the sign-in: password changed or reset, second step reset, deactivated, „Auf
 * allen anderen Geräten abmelden“; a session from before the version existed counts as version 0), 'session_idle' (an
 * hour without activity, see sessionIdle).
 */
export function sessionEnd(user: SessionUser, session: SessionTimes, now: Date = new Date()): SessionEndCode | null {
  if (sessionExpired(user.role, session.loggedInAt, now)) return 'session_expired'
  if ((session.sessionVersion ?? 0) !== (user.sessionVersion ?? 0)) return 'session_revoked'
  if (sessionIdle(user, session, now)) return 'session_idle'
  return null
}

/**
 * Whether a request of the person should write the new activity time into the session: only for accounts with the idle
 * logout, and at most once per ACTIVITY_WRITE_SECONDS (each write sends a new cookie). The caller leaves out the
 * background requests (BACKGROUND_HEADER).
 */
export function activityDue(user: Pick<SessionUser, 'idleLogout'>, session: SessionTimes, now: Date): boolean {
  if (!user.idleLogout) return false
  const at = lastActive(session)
  return Number.isNaN(at) || now.getTime() - at >= ACTIVITY_WRITE_SECONDS * 1000
}
