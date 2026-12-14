import { eq } from 'drizzle-orm'
import { UNKNOWN_USERNAME } from '../../shared/domain/accessLog'
import { todayIso } from '../../shared/domain/dates'
import { idleLogoutApplies, LOGIN_CODE_MINUTES } from '../../shared/domain/loginSecurity'
import { isStaffRole } from '../../shared/domain/roles'
import type { IsoDate } from '../../shared/domain/types'
import type { SessionPayloadUser, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import { employees, users } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { keepFields } from '../lib/session'
import {
  hashPassword, MIN_PASSWORD_LENGTH, needsRehash, prepareDummyVerify, prepareHash, prepareVerify, verifyDummyPassword, verifyPassword,
} from '../lib/password'
import { normalizeUsername } from '../lib/username'
import { resolveFacilityId } from './facilities'
import { accountActor, logAccess, userSubject, type AccessActor } from './accessLog'
import { clearFailures, countFailure, isLocked, lockCode } from './loginAttempts'

type LockCode = ReturnType<typeof lockCode>
import { accountRights } from './permissions'
import { twoFactorDeadline, twoFactorStatusOf, useSecondStep } from './twoFactor'

export { LOCK_MINUTES, MAX_FAILED_LOGINS } from './loginAttempts'

/**
 * The sign-in's outcome: signed in; the password was right and the code of the second step follows ('code', see
 * loginWithCode); or refused – also 'expired' when the code came more than LOGIN_CODE_MINUTES after the password.
 */
export type LoginResult =
  | { ok: true; user: SessionUser }
  | { ok: 'code'; userId: number }
  | { ok: false; reason: 'invalid' | 'locked' | 'left' | 'expired'; lock?: LockCode }

/** The account as the server works with it: facility, permissions and their scopes resolved fresh from the database. */
export function toSessionUser(db: Db, row: typeof users.$inferSelect, today: IsoDate = todayIso()): SessionUser {
  const user = {
    id: row.id, username: row.username, role: row.role,
    employeeId: row.employeeId, mustChangePassword: row.mustChangePassword,
    facilityId: resolveFacilityId(db, row),
  }
  const rights = accountRights(db, user)
  const deadline = twoFactorDeadline(db)
  const twoFactor = twoFactorStatusOf(row, deadline, today)
  return {
    ...user, permissions: rights.permissions, scopes: rights.scopes,
    twoFactor, twoFactorDeadline: twoFactor === 'due' ? deadline : null,
    idleLogout: idleLogoutApplies(row.role, key => rights.permissions.has(key)), sessionVersion: row.sessionVersion,
    sessionKeepId: row.sessionKeepId,
    sessionKeepUntil: row.sessionKeepUntil,
  }
}

/**
 * The user as the session cookie stores it and the browser gets it: the permission set, the scopes and the session
 * version stay on the server.
 */
export function sessionPayload(user: SessionUser): SessionPayloadUser {
  const { permissions: _permissions, scopes: _scopes, sessionVersion: _version, sessionKeepId: _keep, sessionKeepUntil: _until, ...payload } = user
  return payload
}

/**
 * Whether the account belongs to a Leitung, Gruppenleitung or Mitarbeiter whose employee has left (from the day after leaving, in
 * Berlin). Such an account can no longer sign in or keep a session until the Träger deletes it with the employee's
 * „Persönliche Daten“; taking the leaving back (or moving it to a later day) makes it work again. The Träger is never
 * blocked.
 */
function hasLeft(db: Db, row: typeof users.$inferSelect, today: IsoDate): boolean {
  if ((row.role !== 'admin' && !isStaffRole(row.role)) || row.employeeId === null) return false
  const employee = db.select({ leftOn: employees.leftOn }).from(employees).where(eq(employees.id, row.employeeId)).get()
  return employee?.leftOn != null && employee.leftOn < today
}

/**
 * The account's password check with the sign-in's protection: a running lock refuses, a wrong password counts and the
 * MAX_FAILED_LOGINS-th in a row locks the account for LOCK_MINUTES (`lockedNow`: this try locked it). The right one
 * starts the count anew – except when a code of the second step follows (`codeFollows`): then only the right code does,
 * so the password gives no extra tries at the code. A hash of the older, cheaper cost is replaced after the right
 * password (needsRehash). The sign-in and the re-authentication of „Meine Tablet-PIN“ (verifyOwnPassword) share it, so
 * neither can be used to guess the password past the other's lock.
 */
function checkPassword(
  db: Db, user: typeof users.$inferSelect, password: string, now: Date, codeFollows = false,
): 'ok' | 'invalid' | 'locked' | 'lockedNow' {
  // A locked account costs a check as well, so its quick answer does not tell that the name exists.
  if (isLocked(user, now)) return verifyDummyPassword(password) || 'locked'
  if (!verifyPassword(password, user.passwordHash)) return countFailure(db, user, now)
  if (needsRehash(user.passwordHash)) {
    db.update(users).set({ passwordHash: hashPassword(password) }).where(eq(users.id, user.id)).run()
  }
  if (!codeFollows) clearFailures(db, user.id)
  return 'ok'
}

/**
 * Before login: the password check it will make runs in the thread pool (server/lib/password.ts prepareVerify) – against
 * the account's hash, or the dummy hash for an unknown name, a deactivated or a locked account – and so does the new
 * hash after a right password of the older cost. Nothing is counted or written here. The new hash only for an account
 * that is not locked: there a right password signs in anyway, so its extra time tells nothing a guess could use.
 */
export async function prepareLogin(db: Db, username: string, password: string, now: Date = new Date()): Promise<void> {
  const user = db.select().from(users).where(eq(users.username, normalizeUsername(username))).get()
  if (!user || !user.active || isLocked(user, now)) return prepareDummyVerify(password)
  if (await prepareVerify(password, user.passwordHash) && needsRehash(user.passwordHash)) await prepareHash(password)
}

/** Before verifyOwnPassword (Passwort ändern, Meine Tablet-PIN): the check in the thread pool, as prepareLogin. */
export async function prepareOwnPassword(db: Db, userId: number, password: string, now: Date = new Date()): Promise<void> {
  const user = db.select().from(users).where(eq(users.id, userId)).get()
  if (!user) return
  if (isLocked(user, now)) return prepareDummyVerify(password)
  if (await prepareVerify(password, user.passwordHash) && needsRehash(user.passwordHash)) await prepareHash(password)
}

/** Before a new password is stored (changed, set, reset): its hash is made in the thread pool. */
export async function prepareNewPassword(password: string): Promise<void> {
  if (password.length >= MIN_PASSWORD_LENGTH) await prepareHash(password)
}

/** Who tries to sign in: nobody known yet (the account tried is the entry's subject). */
const SIGN_IN_ATTEMPT: AccessActor = { userId: null, name: 'Anmeldeversuch', device: 'office', facilityId: null }

/** A refused sign-in, written as an attempt on the account (see login). */
function refuse(
  db: Db, user: typeof users.$inferSelect | undefined, reason: 'invalid' | 'locked' | 'left' | 'expired', detail: string, now: Date,
  always = false,
): LoginResult {
  const subject = user ? userSubject(db, user.id) : { kind: 'user' as const, id: null, label: UNKNOWN_USERNAME }
  const actor = { ...SIGN_IN_ATTEMPT, device: user?.role === 'terminal' ? 'tablet' as const : 'office' as const }
  logAccess(db, actor, { action: 'access.loginFailed', subject, detail, always }, now)
  if (reason !== 'locked' || !user) return { ok: false, reason }
  // How long the lock runs (it may just have started, longer after wrong codes): the answer's text says it.
  const fresh = db.select({ lockedUntil: users.lockedUntil }).from(users).where(eq(users.id, user.id)).get()
  return { ok: false, reason, lock: lockCode(fresh ?? user, now) }
}

/**
 * The sign-in, each attempt written to the Zugriffsprotokoll: a success by the account (at the tablet as the tablet), a
 * failure as an attempt on the account – for a user name no account has, never the typed name (UNKNOWN_USERNAME). A
 * wrong password and the try that locks are written every time (the lock caps them); the cheap failures (unknown name,
 * deactivated, already locked, left) at most once a minute per account and reason (ACCESS_LOG_FLOOD_MINUTES).
 *
 * An unknown name and a deactivated account cost a password check as well (verifyDummyPassword), so the answer's time
 * does not tell which names exist. With the second step set up, the right password gives `{ ok: 'code' }`: the session
 * then waits for the code (loginWithCode); the success is written there.
 */
export function login(db: Db, username: string, password: string, now: Date = new Date()): LoginResult {
  const user = db.select().from(users).where(eq(users.username, normalizeUsername(username))).get()
  // The subject already says „unbekannter Benutzername“.
  if (!user) return verifyDummyPassword(password) || refuse(db, user, 'invalid', '', now)
  if (!user.active) return verifyDummyPassword(password) || refuse(db, user, 'invalid', 'Zugang deaktiviert', now)
  const today = todayIso(now)
  const codeFollows = twoFactorStatusOf(user, twoFactorDeadline(db), today) === 'on'
  const checked = checkPassword(db, user, password, now, codeFollows)
  if (checked === 'locked') return refuse(db, user, 'locked', 'gesperrt nach zu vielen Fehlversuchen', now)
  if (checked === 'lockedNow') return refuse(db, user, 'locked', 'falsches Passwort, jetzt gesperrt', now, true)
  if (checked === 'invalid') return refuse(db, user, 'invalid', 'falsches Passwort', now, true)
  // Only after the right password, so the answer tells nothing to someone who does not know it.
  if (hasLeft(db, user, today)) return refuse(db, user, 'left', 'Person ausgeschieden', now)
  if (codeFollows) return { ok: 'code', userId: user.id }
  const session = toSessionUser(db, user, today)
  logAccess(db, session, { action: 'access.login', subject: userSubject(db, user.id) }, now)
  return { ok: true, user: session }
}

/**
 * The second step of the sign-in: the code of the app or a Wiederherstellungs-Code for the account whose password was
 * right at `passwordAt` (the session's pendingLogin). Later than LOGIN_CODE_MINUTES: 'expired' (the sign-in starts over).
 * A wrong code counts like a wrong password (and locks the account at the fifth failure in a row); the right one starts
 * the count anew. A sign-in with a Wiederherstellungs-Code is written as such.
 */
export function loginWithCode(db: Db, userId: number, passwordAt: string, code: string, now: Date = new Date()): LoginResult {
  const user = db.select().from(users).where(eq(users.id, userId)).get()
  if (!user || !user.active) return refuse(db, user, 'invalid', 'Zugang deaktiviert', now)
  const started = Date.parse(passwordAt)
  if (Number.isNaN(started) || now.getTime() - started > LOGIN_CODE_MINUTES * 60_000 || started > now.getTime()) {
    return { ok: false, reason: 'expired' }
  }
  if (isLocked(user, now)) return refuse(db, user, 'locked', 'gesperrt nach zu vielen Fehlversuchen', now)
  const today = todayIso(now)
  if (hasLeft(db, user, today)) return refuse(db, user, 'left', 'Person ausgeschieden', now)
  const used = useSecondStep(db, user, code, now)
  if (used === null) {
    if (countFailure(db, user, now, { code: true }) === 'lockedNow') return refuse(db, user, 'locked', 'falscher Code, jetzt gesperrt', now, true)
    return refuse(db, user, 'invalid', 'falscher Code (zweiter Anmeldeschritt)', now, true)
  }
  clearFailures(db, user.id)
  const session = toSessionUser(db, db.select().from(users).where(eq(users.id, userId)).get()!, today)
  logAccess(db, session, {
    action: used === 'recovery' ? 'access.recoveryLogin' : 'access.login', subject: userSubject(db, user.id),
    detail: used === 'recovery' ? '' : 'mit zweitem Anmeldeschritt',
  }, now)
  return { ok: true, user: session }
}

/** The account behind a session; null when it is gone, deactivated or belongs to someone who has left (see hasLeft). */
export function getActiveUser(db: Db, id: number, today: IsoDate = todayIso()): SessionUser | null {
  const row = db.select().from(users).where(eq(users.id, id)).get()
  return row && row.active && !hasLeft(db, row, today) ? toSessionUser(db, row, today) : null
}

/**
 * Re-authentication of the signed-in account with its password, counted like a sign-in (checkPassword): 429
 * login_locked while (or as soon as) the account is locked, 400 wrong_password otherwise. The try that locks the account
 * is written to the Zugriffsprotokoll (as the account itself, on its own account). The password alone (no code of the
 * second step): the session already passed the second step at its sign-in.
 */
export function verifyOwnPassword(db: Db, userId: number, password: string, now: Date = new Date()): void {
  const user = db.select().from(users).where(eq(users.id, userId)).get()
  if (!user) throw new ServiceError(404, 'user_not_found')
  const checked = checkPassword(db, user, password, now)
  if (checked === 'lockedNow') {
    const actor = accountActor(db, { ...user, facilityId: resolveFacilityId(db, user) })
    logAccess(db, actor, {
      action: 'access.loginFailed', subject: userSubject(db, user.id), detail: 'Passwortabfrage: falsches Passwort, jetzt gesperrt', always: true,
    }, now)
  }
  if (checked === 'locked' || checked === 'lockedNow') {
    const fresh = db.select({ lockedUntil: users.lockedUntil }).from(users).where(eq(users.id, userId)).get()
    throw new ServiceError(429, lockCode(fresh ?? user, now))
  }
  if (checked === 'invalid') throw new ServiceError(400, 'wrong_password')
}

/** A new password needs at least MIN_PASSWORD_LENGTH (12) characters; 400 password_too_short otherwise. */
export function assertPasswordStrength(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) throw new ServiceError(400, 'password_too_short')
}

/**
 * Raises the account's session version: every session signed in before ends at its next request. `keepSessionId`: the
 * session (h3 session id) that did it itself and goes on – an older cookie of it that comes back within
 * SESSION_KEEP_SECONDS stays valid (server/lib/session.ts keptSession). Returns the new version.
 */
export function bumpSessionVersion(db: Db, userId: number, keepSessionId: string | null = null, now: Date = new Date()): number {
  const row = db.select({ version: users.sessionVersion }).from(users).where(eq(users.id, userId)).get()
  if (!row) throw new ServiceError(404, 'user_not_found')
  db.update(users).set({ sessionVersion: row.version + 1, ...keepFields(keepSessionId, now) }).where(eq(users.id, userId)).run()
  return row.version + 1
}

/**
 * „Passwort ändern“: the current password is checked first and counted like a sign-in (verifyOwnPassword – 400
 * wrong_password, 429 login_locked while the account is locked), so the form can neither be used to guess the password
 * past the lock nor tell through the new password's check (password_too_short) whether a guess was right. Every other
 * session of the account ends (the session version rises); the route gives the current one the new version. Returns it.
 */
export function changePassword(
  db: Db, userId: number, currentPassword: string, newPassword: string, now: Date = new Date(), keepSessionId: string | null = null,
): number {
  verifyOwnPassword(db, userId, currentPassword, now)
  assertPasswordStrength(newPassword)
  db.update(users)
    .set({ passwordHash: hashPassword(newPassword), mustChangePassword: false })
    .where(eq(users.id, userId)).run()
  return bumpSessionVersion(db, userId, keepSessionId, now)
}
