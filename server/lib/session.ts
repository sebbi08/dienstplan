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
  /** The h3 session id (inside the sealed cookie; it stays the same while the session is updated). */
  id?: string
  loggedInAt?: string
  lastActiveAt?: string
  sessionVersion?: number
}

/** The person's last activity; NaN for a session from before it was stored (it starts counting at its next request). */
function lastActive(session: SessionTimes): number {
  return Date.parse(session.lastActiveAt ?? '')
}

/**
 * Whether an account that sees child or personnel records (user.idleLogout, shared/domain/loginSecurity.ts) has been
 * inactive for more than IDLE_LOGOUT_MINUTES. Other accounts and the tablet: never. A session without a stored activity
 * (signed in before the update) is not idle: its next request stores one (activityDue), a background request too.
 */
export function sessionIdle(user: Pick<SessionUser, 'idleLogout'>, session: SessionTimes, now: Date = new Date()): boolean {
  if (!user.idleLogout) return false
  const at = lastActive(session)
  return !Number.isNaN(at) && now.getTime() - at > IDLE_LOGOUT_MINUTES * 60_000
}

/**
 * Why the session is over, null while it holds: 'session_expired' (30 days, or no login time), 'session_revoked' (the
 * account's session version rose since the sign-in: password changed or reset, second step reset, deactivated, „Auf
 * allen anderen Geräten abmelden“; a session from before the version existed counts as version 0), 'session_idle' (an
 * hour without activity, see sessionIdle). The session that raised the version itself stays valid for a moment
 * (keptSession).
 */
export function sessionEnd(user: SessionUser, session: SessionTimes, now: Date = new Date()): SessionEndCode | null {
  if (sessionExpired(user.role, session.loggedInAt, now)) return 'session_expired'
  if ((session.sessionVersion ?? 0) !== (user.sessionVersion ?? 0) && !keptSession(user, session, now)) return 'session_revoked'
  if (sessionIdle(user, session, now)) return 'session_idle'
  return null
}

/**
 * How long the session that raised the account's version itself may come back with the version directly before
 * (keptSession): long enough for an answer that was under way, short enough that a stolen copy of the cookie does not
 * outlast „Auf allen anderen Geräten abmelden“.
 */
export const SESSION_KEEP_SECONDS = 2 * 60

/** The columns that note the kept session when the version rises (users.session_keep_id, users.session_keep_until). */
export function keepFields(keepSessionId: string | null, now: Date = new Date()): { sessionKeepId: string | null; sessionKeepUntil: string | null } {
  return keepSessionId
    ? { sessionKeepId: keepSessionId, sessionKeepUntil: new Date(now.getTime() + SESSION_KEEP_SECONDS * 1000).toISOString() }
    : { sessionKeepId: null, sessionKeepUntil: null }
}

/**
 * The session that raised the account's version itself (own password change, „Auf allen anderen Geräten abmelden“,
 * setting the second step up), coming back with its older cookie: an answer that was under way reached the browser
 * after the one with the new version. Valid only with exactly the version before the current one and only until
 * SESSION_KEEP_SECONDS after the raise – the same id is in every copy of that cookie, so a copy taken earlier (a shared
 * PC, a copied browser profile) must not stay valid for longer. Its id is inside the sealed cookie, so no other
 * session can claim it. requireUser then gives the cookie the current version.
 */
export function keptSession(
  user: Pick<SessionUser, 'sessionKeepId' | 'sessionKeepUntil' | 'sessionVersion'>, session: SessionTimes, now: Date = new Date(),
): boolean {
  return !!user.sessionKeepId && session.id === user.sessionKeepId
    && !!user.sessionKeepUntil && now.toISOString() < user.sessionKeepUntil
    && (session.sessionVersion ?? 0) === (user.sessionVersion ?? 0) - 1
}

/**
 * Whether a request of the person should write the new activity time into the session: for every own account (not the
 * tablet) – so an account that gains the idle logout later (promoted, a new right) is measured from its last real
 * activity –, at most once per ACTIVITY_WRITE_SECONDS (each write sends a new cookie). The caller leaves out the
 * background requests (BACKGROUND_HEADER), except for a session without a stored activity.
 */
export function activityDue(user: Pick<SessionUser, 'role'>, session: SessionTimes, now: Date): boolean {
  if (user.role === 'terminal') return false
  const at = lastActive(session)
  return Number.isNaN(at) || now.getTime() - at >= ACTIVITY_WRITE_SECONDS * 1000
}
