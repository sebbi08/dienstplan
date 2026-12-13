import { eq } from 'drizzle-orm'
import { UNKNOWN_USERNAME } from '../../shared/domain/accessLog'
import { todayIso } from '../../shared/domain/dates'
import { isStaffRole } from '../../shared/domain/roles'
import type { IsoDate } from '../../shared/domain/types'
import type { SessionPayloadUser, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import { employees, users } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { hashPassword, MIN_PASSWORD_LENGTH, verifyPassword } from '../lib/password'
import { normalizeUsername } from '../lib/username'
import { resolveFacilityId } from './facilities'
import { accountActor, logAccess, userSubject, type AccessActor } from './accessLog'
import { accountRights } from './permissions'

export const MAX_FAILED_LOGINS = 5
export const LOCK_MINUTES = 15

export type LoginResult = { ok: true; user: SessionUser } | { ok: false; reason: 'invalid' | 'locked' | 'left' }

/** The account as the server works with it: facility, permissions and their scopes resolved fresh from the database. */
export function toSessionUser(db: Db, row: typeof users.$inferSelect): SessionUser {
  const user = {
    id: row.id, username: row.username, role: row.role,
    employeeId: row.employeeId, mustChangePassword: row.mustChangePassword,
    facilityId: resolveFacilityId(db, row),
  }
  const rights = accountRights(db, user)
  return { ...user, permissions: rights.permissions, scopes: rights.scopes }
}

/** The user as the session cookie stores it and the browser gets it: the permission set and scopes stay on the server. */
export function sessionPayload(user: SessionUser): SessionPayloadUser {
  const { permissions: _permissions, scopes: _scopes, ...payload } = user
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
 * MAX_FAILED_LOGINS-th in a row locks the account for LOCK_MINUTES (`lockedNow`: this try locked it), the right one
 * starts the count anew. The sign-in and the re-authentication of „Meine Tablet-PIN“ (verifyOwnPassword) share it, so
 * neither can be used to guess the password past the other's lock.
 */
function checkPassword(db: Db, user: typeof users.$inferSelect, password: string, now: Date): 'ok' | 'invalid' | 'locked' | 'lockedNow' {
  if (user.lockedUntil && user.lockedUntil > now.toISOString()) return 'locked'

  if (!verifyPassword(password, user.passwordHash)) {
    const failed = user.failedLogins + 1
    if (failed >= MAX_FAILED_LOGINS) {
      const lockedUntil = new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString()
      db.update(users).set({ failedLogins: 0, lockedUntil }).where(eq(users.id, user.id)).run()
      return 'lockedNow'
    }
    db.update(users).set({ failedLogins: failed }).where(eq(users.id, user.id)).run()
    return 'invalid'
  }

  db.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, user.id)).run()
  return 'ok'
}

/** Who tries to sign in: nobody known yet (the account tried is the entry's subject). */
const SIGN_IN_ATTEMPT: AccessActor = { userId: null, name: 'Anmeldeversuch', device: 'office', facilityId: null }

/**
 * The sign-in, each attempt written to the Zugriffsprotokoll: a success by the account (at the tablet as the tablet), a
 * failure as an attempt on the account – for a user name no account has, never the typed name (UNKNOWN_USERNAME). A
 * wrong password and the try that locks are written every time (the lock caps them); the cheap failures (unknown name,
 * deactivated, already locked, left) at most once a minute per account and reason (ACCESS_LOG_FLOOD_MINUTES).
 */
export function login(db: Db, username: string, password: string, now: Date = new Date()): LoginResult {
  const user = db.select().from(users).where(eq(users.username, normalizeUsername(username))).get()
  const failed = (reason: 'invalid' | 'locked' | 'left', detail: string, always = false): LoginResult => {
    const subject = user ? userSubject(db, user.id) : { kind: 'user' as const, id: null, label: UNKNOWN_USERNAME }
    const actor = { ...SIGN_IN_ATTEMPT, device: user?.role === 'terminal' ? 'tablet' as const : 'office' as const }
    logAccess(db, actor, { action: 'access.loginFailed', subject, detail, always }, now)
    return { ok: false, reason }
  }
  // The subject already says „unbekannter Benutzername“.
  if (!user) return failed('invalid', '')
  if (!user.active) return failed('invalid', 'Zugang deaktiviert')
  const checked = checkPassword(db, user, password, now)
  if (checked === 'locked') return failed('locked', 'gesperrt nach zu vielen Fehlversuchen')
  if (checked === 'lockedNow') return failed('locked', 'falsches Passwort, jetzt gesperrt', true)
  if (checked === 'invalid') return failed('invalid', 'falsches Passwort', true)
  // Only after the right password, so the answer tells nothing to someone who does not know it.
  if (hasLeft(db, user, todayIso(now))) return failed('left', 'Person ausgeschieden')
  const session = toSessionUser(db, user)
  logAccess(db, session, { action: 'access.login', subject: userSubject(db, user.id) }, now)
  return { ok: true, user: session }
}

/** The account behind a session; null when it is gone, deactivated or belongs to someone who has left (see hasLeft). */
export function getActiveUser(db: Db, id: number, today: IsoDate = todayIso()): SessionUser | null {
  const row = db.select().from(users).where(eq(users.id, id)).get()
  return row && row.active && !hasLeft(db, row, today) ? toSessionUser(db, row) : null
}

/**
 * Re-authentication of the signed-in account with its password, counted like a sign-in (checkPassword): 429
 * login_locked while (or as soon as) the account is locked, 400 wrong_password otherwise. The try that locks the account
 * is written to the Zugriffsprotokoll (as the account itself, on its own account).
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
  if (checked === 'locked' || checked === 'lockedNow') throw new ServiceError(429, 'login_locked')
  if (checked === 'invalid') throw new ServiceError(400, 'wrong_password')
}

export function assertPasswordStrength(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) throw new ServiceError(400, 'password_too_short')
}

/**
 * „Passwort ändern“: the current password is checked first and counted like a sign-in (verifyOwnPassword – 400
 * wrong_password, 429 login_locked while the account is locked), so the form can neither be used to guess the password
 * past the lock nor tell through the new password's check (password_too_short) whether a guess was right.
 */
export function changePassword(
  db: Db, userId: number, currentPassword: string, newPassword: string, now: Date = new Date(),
): void {
  verifyOwnPassword(db, userId, currentPassword, now)
  assertPasswordStrength(newPassword)
  db.update(users)
    .set({ passwordHash: hashPassword(newPassword), mustChangePassword: false })
    .where(eq(users.id, userId)).run()
}
