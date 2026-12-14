import type { Role } from '../types/api'
import type { PermissionKey } from './permissions'
import { isManager } from './roles'

/**
 * „Anmeldung sicherer“: the second sign-in step with an authenticator app (TOTP), the sign-out after inactivity and the
 * revocation of sessions. The server enforces all of it (server/services/twoFactor.ts, server/lib/session.ts,
 * server/utils/auth.ts); the pages use these values for what they show.
 */

/**
 * The second step of an account:
 * - 'off': not required and not set up (a Gruppenleitung or Mitarbeiter who did not choose it; the tablet always);
 * - 'on': set up – every sign-in asks for the code;
 * - 'due': required (Träger, Leitung) but not set up yet, inside the transition period: a banner on every page;
 * - 'required': required and not set up, no period (left): after the password only the setup page opens.
 */
export const TWO_FACTOR_STATUSES = ['off', 'on', 'due', 'required'] as const
export type TwoFactorStatus = typeof TWO_FACTOR_STATUSES[number]

/**
 * New passwords need at least this many characters (server/services/auth.ts assertPasswordStrength); the password
 * fields of the pages say so (minlength). Passwords set before the minimum rose from 8 stay valid.
 */
export const MIN_PASSWORD_LENGTH = 12

/** Days the accounts that existed at the update have for setting the second step up. */
export const TWO_FACTOR_GRACE_DAYS = 14
/** How many Wiederherstellungs-Codes the setup and „Neue Codes erstellen“ give. */
export const RECOVERY_CODE_COUNT = 10
/** Minutes between the right password and the code before the sign-in starts over. */
export const LOGIN_CODE_MINUTES = 5

/** Whether the role must use the second step: the Träger and the Leitung (who see every child record and file). */
export function twoFactorRequiredRole(role: Role): boolean {
  return isManager(role)
}

/** Whether the account may set the second step up at all: every own account, never the facility's tablet. */
export function twoFactorPossible(role: Role): boolean {
  return role !== 'terminal'
}

/** Minutes without a request of the person after which an account that sees child or personnel records is signed out. */
export const IDLE_LOGOUT_MINUTES = 60
/** The warning „Du wirst gleich abgemeldet“ comes this many minutes before. */
export const IDLE_WARNING_MINUTES = 2
/** The last activity is written into the session at most once per this many seconds. */
export const ACTIVITY_WRITE_SECONDS = 60

/**
 * The keys that open child records or personnel files with the own account: the Kinderakte (children.ownAccount – the
 * Mitarbeiter account reads children only at the tablet), the personnel files (employees.view) and the Bewerbungen
 * (visits.applicants.view). An account holding any of them – and always the Träger and the Leitung – is signed out after
 * IDLE_LOGOUT_MINUTES without activity; everyone else keeps the 30-day limit only, the tablet stays signed in.
 */
export const IDLE_LOGOUT_KEYS: readonly PermissionKey[] = ['children.ownAccount', 'employees.view', 'visits.applicants.view']

export function idleLogoutApplies(role: Role, has: (key: PermissionKey) => boolean): boolean {
  if (role === 'terminal') return false
  return isManager(role) || IDLE_LOGOUT_KEYS.some(has)
}

/**
 * When the page expects the sign-out after inactivity (ms since 1970), for the warning before it
 * (app/components/IdleWarning.vue): from the last activity the session holds (`lastActiveAt` of GET /api/_auth/session)
 * and the last request of the person this page sent. The server writes the activity at most once per
 * ACTIVITY_WRITE_SECONDS, so a request counts that much earlier – the warning never comes too late. Another tab of the
 * same session only moves it once the page asks the session again.
 */
export function idleDeadline(sessionActiveAt: string | undefined, lastRequestAt: number): number {
  const stored = sessionActiveAt ? Date.parse(sessionActiveAt) : Number.NaN
  const fromRequest = lastRequestAt - ACTIVITY_WRITE_SECONDS * 1000
  const last = Number.isNaN(stored) ? fromRequest : Math.max(stored, fromRequest)
  return last + IDLE_LOGOUT_MINUTES * 60_000
}

/**
 * Requests the page makes by itself (refreshing a count, asking for the tablet's unlock state) send this header with
 * the value '1': they neither count as activity nor keep the session alive; they are refused like any other request
 * once the session is over.
 */
export const BACKGROUND_HEADER = 'x-background'
/** The headers of such a request ($fetch / useFetch `headers`). */
export const BACKGROUND_HEADERS: Readonly<Record<string, string>> = { [BACKGROUND_HEADER]: '1' }

/** The codes of the 401 answer that ended a session, which the pages tell apart for the login page's notice. */
export const SESSION_END_CODES = ['session_expired', 'session_idle', 'session_revoked'] as const
export type SessionEndCode = typeof SESSION_END_CODES[number]
