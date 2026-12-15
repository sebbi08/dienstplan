import { randomBytes, scryptSync } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { accessLog, appSettings, employees, twoFactorRecoveryCodes, users } from '../../server/db/schema'
import { ADMIN_RESET_KEY, resetAdminFromEnv } from '../../server/db/seed'
import { hashPassword, hashPin, MIN_PASSWORD_LENGTH, verifyPassword } from '../../server/lib/password'
import { activityDue, keepFields, SESSION_KEEP_SECONDS, sessionEnd, sessionIdle } from '../../server/lib/session'
import { clientAddress } from '../../server/lib/loginRateLimit'
import { openSecret } from '../../server/lib/secretBox'
import { totpCode, totpStep } from '../../server/lib/totp'
import {
  assertPasswordStrength, bumpSessionVersion, changePassword, getActiveUser, login, loginWithCode, MAX_FAILED_LOGINS,
} from '../../server/services/auth'
import {
  confirmTwoFactorSetup, renewRecoveryCodes, startTwoFactorSetup, TWO_FACTOR_DEADLINE_KEY, twoFactorDeadline, twoFactorState,
} from '../../server/services/twoFactor'
import { createUser, listUsers, resetPassword, resetTwoFactor, updateUser } from '../../server/services/users'
import { saveBundleOverride } from '../../server/services/permissions'
import { deleteImmediateData } from '../../server/services/employeeDeletion'
import { verifyEmployeePin } from '../../server/services/terminal'
import { addDays, todayIso } from '../../shared/domain/dates'
import { idleLogoutApplies, IDLE_LOGOUT_MINUTES } from '../../shared/domain/loginSecurity'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb, errorCode, TEST_PASSWORD } from '../helpers/fixtures'

/**
 * „Anmeldung sicherer“: the second sign-in step (TOTP, Wiederherstellungs-Codes, transition period, reset by the Träger),
 * the session version, the idle logout and the password hardening (server/services/auth.ts, twoFactor.ts, users.ts,
 * server/lib/session.ts).
 */

let db: Db
beforeEach(() => {
  db = createTestDb()
})

const NOW = new Date('2026-12-15T09:00:00.000Z')
const later = (seconds: number) => new Date(NOW.getTime() + seconds * 1000)

function setDeadline(value: string) {
  db.update(appSettings).set({ value }).where(eq(appSettings.key, TWO_FACTOR_DEADLINE_KEY)).run()
}

/** Sets the second step up for the account at NOW and returns the plain secret and the Wiederherstellungs-Codes. */
function setUp(user: Pick<SessionUser, 'id'>, at = NOW): { secret: string; codes: string[] } {
  const { secret } = startTwoFactorSetup(db, user)
  const { codes } = confirmTwoFactorSetup(db, user, totpCode(secret, at), at)
  return { secret, codes }
}

function row(id: number) {
  return db.select().from(users).where(eq(users.id, id)).get()!
}

function logged(action: string) {
  return db.select().from(accessLog).where(eq(accessLog.action, action as never)).all()
}

describe('the transition period', () => {
  it('is written once by the migration: 14 days after the update', () => {
    const deadline = twoFactorDeadline(db)!
    const today = todayIso()
    expect(deadline).toBe(addDays(today, 14))
  })

  it('shows a Träger or Leitung account of the update a banner until the deadline, then requires the setup', () => {
    setDeadline('2026-12-28')
    const leitung = addUser(db, 'leitung', 'admin')
    expect(twoFactorState(db, leitung.id, '2026-12-28')).toMatchObject({ status: 'due', deadline: '2026-12-28' })
    expect(twoFactorState(db, leitung.id, '2026-12-29')).toMatchObject({ status: 'required', deadline: null })
    expect(getActiveUser(db, leitung.id, '2026-12-20')).toMatchObject({ twoFactor: 'due', twoFactorDeadline: '2026-12-28' })
  })

  it('gives new Träger and Leitung accounts no period, nor an account promoted to Leitung', () => {
    setDeadline('2099-12-31')
    const provider = addUser(db, 'traeger', 'provider')
    const created = createUser(db, provider, { username: 'neu', password: 'neues-passwort-12', role: 'admin', employeeId: null })
    expect(created.twoFactor).toBe('required')
    const anna = addEmployee(db, 'Anna')
    const observer = createUser(db, provider, { username: 'anna', password: 'neues-passwort-12', role: 'observer', employeeId: anna })
    expect(observer.twoFactor).toBe('off')
    // An account of the update promoted later: no period either.
    const ben = addEmployee(db, 'Ben')
    const old = addUser(db, 'ben', 'observer', ben)
    expect(updateUser(db, provider, old.id, { role: 'admin', employeeId: ben, active: true }).twoFactor).toBe('required')
  })

  it('never asks the tablet, and leaves Gruppenleitung and Mitarbeiter free to choose', () => {
    setDeadline('2000-01-01')
    expect(getActiveUser(db, addUser(db, 'tablet', 'terminal').id)!.twoFactor).toBe('off')
    expect(getActiveUser(db, addUser(db, 'gl', 'group_lead', addEmployee(db, 'Gina')).id)!.twoFactor).toBe('off')
    expect(errorCode(() => startTwoFactorSetup(db, addUser(db, 'tablet2', 'terminal')))).toBe('forbidden')
  })
})

describe('setting the second step up', () => {
  it('confirms the secret with a code, stores it encrypted, gives ten codes and logs it', () => {
    const leitung = addUser(db, 'leitung', 'admin')
    const setup = startTwoFactorSetup(db, leitung)
    expect(setup.otpauthUrl).toBe(`otpauth://totp/Dienstplan:leitung?secret=${setup.secret}&issuer=Dienstplan`)
    expect(setup.qrSvg).toMatch(/^<svg /)
    expect(row(leitung.id).totpSecret).toBeNull()
    expect(errorCode(() => confirmTwoFactorSetup(db, leitung, '000000', NOW))).toBe('code_invalid')
    const { codes } = confirmTwoFactorSetup(db, leitung, totpCode(setup.secret, NOW), NOW)
    expect(codes).toHaveLength(10)
    expect(new Set(codes).size).toBe(10)
    for (const code of codes) expect(code).toMatch(/^[0-9a-hjkmnp-tv-z]{5}-[0-9a-hjkmnp-tv-z]{5}$/)
    const stored = row(leitung.id)
    expect(stored.totpSecret).not.toContain(setup.secret)
    expect(openSecret(stored.totpSecret!)).toBe(setup.secret)
    expect(stored.totpPendingSecret).toBeNull()
    const hashes = db.select().from(twoFactorRecoveryCodes).where(eq(twoFactorRecoveryCodes.userId, leitung.id)).all()
    expect(hashes).toHaveLength(10)
    for (const hash of hashes) expect(codes.map(code => code.replace('-', ''))).not.toContain(hash.codeHash)
    expect(twoFactorState(db, leitung.id)).toMatchObject({ status: 'on', recoveryCodesLeft: 10 })
    expect(errorCode(() => startTwoFactorSetup(db, leitung))).toBe('two_factor_on')
  })

  it('keeps it required for a Mitarbeiter who chose it', () => {
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    setUp(anna)
    expect(row(anna.id).twoFactorOptIn).toBe(true)
  })
})

describe('switched off (NUXT_TWO_FACTOR not „on“, the default)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('signs in with the password alone, also an account that set it up; no banner, no setup; on again it asks again', () => {
    const leitung = addUser(db, 'leitung', 'admin')
    const traeger = addUser(db, 'traeger', 'provider')
    setUp(leitung)
    vi.stubEnv('NUXT_TWO_FACTOR', '')
    expect(login(db, 'leitung', TEST_PASSWORD, later(60)).ok).toBe(true)
    expect(login(db, 'traeger', TEST_PASSWORD, later(60)).ok).toBe(true)
    expect(twoFactorState(db, traeger.id, todayIso(NOW))).toMatchObject({ status: 'off', possible: false })
    expect(errorCode(() => startTwoFactorSetup(db, traeger))).toBe('forbidden')
    // The secret stays stored: switched on again, the code is asked again.
    expect(row(leitung.id).totpSecret).not.toBeNull()
    vi.stubEnv('NUXT_TWO_FACTOR', 'on')
    expect(login(db, 'leitung', TEST_PASSWORD, later(120))).toEqual({ ok: 'code', userId: leitung.id })
  })
})

describe('signing in with the second step', () => {
  let leitung: SessionUser
  let secret: string
  let codes: string[]
  beforeEach(() => {
    leitung = addUser(db, 'leitung', 'admin')
    ;({ secret, codes } = setUp(leitung))
  })

  it('signs in without the step as before', () => {
    addUser(db, 'traeger', 'provider')
    expect(login(db, 'traeger', TEST_PASSWORD, NOW).ok).toBe(true)
  })

  it('asks for the code after the right password, and signs in with the right one', () => {
    const first = login(db, 'leitung', TEST_PASSWORD, later(60))
    expect(first).toEqual({ ok: 'code', userId: leitung.id })
    // Nothing is written as a sign-in yet.
    expect(logged('access.login')).toHaveLength(0)
    const result = loginWithCode(db, leitung.id, later(60).toISOString(), totpCode(secret, later(70)), later(70))
    expect(result.ok).toBe(true)
    expect(logged('access.login')).toMatchObject([{ actorUserId: leitung.id, detail: 'mit zweitem Anmeldeschritt' }])
  })

  it('refuses a wrong code, and the same code a second time', () => {
    const at = later(120)
    expect(loginWithCode(db, leitung.id, at.toISOString(), '000000', at)).toEqual({ ok: false, reason: 'invalid' })
    expect(logged('access.loginFailed')).toMatchObject([{ detail: 'falscher Code (zweiter Anmeldeschritt)' }])
    const code = totpCode(secret, at)
    expect(loginWithCode(db, leitung.id, at.toISOString(), code, at).ok).toBe(true)
    expect(loginWithCode(db, leitung.id, at.toISOString(), code, later(125))).toEqual({ ok: false, reason: 'invalid' })
    // The code of the setup itself (step of NOW) does not count again either.
    expect(row(leitung.id).totpLastStep).toBe(totpStep(at))
  })

  it('takes each Wiederherstellungs-Code once, as typed, and writes that it was used', () => {
    const at = later(300)
    const typed = codes[3]!.toUpperCase().replace('-', ' ')
    expect(loginWithCode(db, leitung.id, at.toISOString(), typed, at).ok).toBe(true)
    expect(logged('access.recoveryLogin')).toMatchObject([{ actorUserId: leitung.id }])
    expect(loginWithCode(db, leitung.id, at.toISOString(), codes[3]!, at)).toEqual({ ok: false, reason: 'invalid' })
    expect(twoFactorState(db, leitung.id).recoveryCodesLeft).toBe(9)
    expect(loginWithCode(db, leitung.id, at.toISOString(), 'zzzzz-zzzzz', at)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('lets the code come at most five minutes after the password', () => {
    const at = later(600)
    expect(loginWithCode(db, leitung.id, later(299).toISOString(), totpCode(secret, at), at)).toEqual({ ok: false, reason: 'expired' })
  })

  it('counts wrong codes with wrong passwords; the right password alone does not start the count anew', () => {
    const at = later(900)
    for (let attempt = 1; attempt < MAX_FAILED_LOGINS; attempt++) {
      expect(login(db, 'leitung', TEST_PASSWORD, at).ok).toBe('code')
      expect(loginWithCode(db, leitung.id, at.toISOString(), '000000', at).ok).toBe(false)
    }
    expect(login(db, 'leitung', TEST_PASSWORD, at).ok).toBe('code')
    const locked = { ok: false, reason: 'locked', lock: 'login_locked' }
    expect(loginWithCode(db, leitung.id, at.toISOString(), '000000', at)).toEqual(locked)
    expect(loginWithCode(db, leitung.id, at.toISOString(), totpCode(secret, at), at)).toEqual(locked)
    expect(login(db, 'leitung', TEST_PASSWORD, at)).toEqual(locked)
  })

  it('locks longer after each round of wrong codes: 15 minutes, 1 hour, then 24 hours; a sign-in starts anew', () => {
    let at = later(900)
    const wrongRound = () => {
      for (let attempt = 1; attempt <= MAX_FAILED_LOGINS; attempt++) {
        expect(login(db, 'leitung', TEST_PASSWORD, at).ok).toBe('code')
        loginWithCode(db, leitung.id, at.toISOString(), '000000', at)
      }
      return Math.round((Date.parse(row(leitung.id).lockedUntil!) - at.getTime()) / 60_000)
    }
    const after = (minutes: number) => new Date(at.getTime() + minutes * 60_000 + 1000)
    expect(wrongRound()).toBe(15)
    expect(login(db, 'leitung', TEST_PASSWORD, at)).toMatchObject({ reason: 'locked', lock: 'login_locked' })
    at = after(15)
    expect(wrongRound()).toBe(60)
    expect(login(db, 'leitung', TEST_PASSWORD, at)).toMatchObject({ reason: 'locked', lock: 'login_locked_hour' })
    at = after(60)
    expect(wrongRound()).toBe(24 * 60)
    expect(login(db, 'leitung', TEST_PASSWORD, at)).toMatchObject({ reason: 'locked', lock: 'login_locked_day' })
    at = after(24 * 60)
    expect(wrongRound()).toBe(24 * 60)
    // Wrong passwords alone never lock for longer than 15 minutes (anyone could keep the person out otherwise).
    at = after(24 * 60)
    for (let attempt = 1; attempt <= MAX_FAILED_LOGINS; attempt++) login(db, 'leitung', 'falsch', at)
    expect(Math.round((Date.parse(row(leitung.id).lockedUntil!) - at.getTime()) / 60_000)).toBe(15)
    // A complete sign-in starts at 15 minutes again.
    at = after(15)
    expect(login(db, 'leitung', TEST_PASSWORD, at).ok).toBe('code')
    expect(loginWithCode(db, leitung.id, at.toISOString(), totpCode(secret, at), at).ok).toBe(true)
    expect(row(leitung.id)).toMatchObject({ codeLockLevel: 0, lockedUntil: null, failedLogins: 0 })
    at = after(1)
    expect(wrongRound()).toBe(15)
  })

  it('locks longer when a wrong code is anywhere in the round, also when a wrong password ends it', () => {
    let at = later(900)
    const round = () => {
      for (let attempt = 1; attempt < MAX_FAILED_LOGINS; attempt++) {
        expect(login(db, 'leitung', TEST_PASSWORD, at).ok).toBe('code')
        expect(loginWithCode(db, leitung.id, at.toISOString(), '000000', at).ok).toBe(false)
      }
      expect(row(leitung.id).codeFailedInRound).toBe(true)
      // The fifth try is a wrong password: it locks, and the round's wrong codes decide how long.
      expect(login(db, 'leitung', 'falsch', at)).toMatchObject({ ok: false, reason: 'locked' })
      expect(row(leitung.id).codeFailedInRound).toBe(false)
      return Math.round((Date.parse(row(leitung.id).lockedUntil!) - at.getTime()) / 60_000)
    }
    expect(round()).toBe(15)
    at = new Date(at.getTime() + 15 * 60_000 + 1000)
    expect(round()).toBe(60)
    expect(login(db, 'leitung', TEST_PASSWORD, at)).toMatchObject({ reason: 'locked', lock: 'login_locked_hour' })
    // A complete sign-in clears the mark with the count.
    at = new Date(at.getTime() + 60 * 60_000 + 1000)
    expect(login(db, 'leitung', TEST_PASSWORD, at).ok).toBe('code')
    expect(loginWithCode(db, leitung.id, at.toISOString(), '000000', at).ok).toBe(false)
    expect(login(db, 'leitung', TEST_PASSWORD, at).ok).toBe('code')
    expect(loginWithCode(db, leitung.id, at.toISOString(), totpCode(secret, at), at).ok).toBe(true)
    expect(row(leitung.id)).toMatchObject({ codeFailedInRound: false, codeLockLevel: 0, failedLogins: 0 })
  })

  it('makes new Wiederherstellungs-Codes only with a current code of the app; the old ones stop working', () => {
    const at = later(1200)
    expect(errorCode(() => renewRecoveryCodes(db, leitung, codes[0]!, at))).toBe('code_invalid')
    const fresh = renewRecoveryCodes(db, leitung, totpCode(secret, at), at)
    expect(fresh).toHaveLength(10)
    expect(loginWithCode(db, leitung.id, at.toISOString(), codes[0]!, at).ok).toBe(false)
    expect(loginWithCode(db, leitung.id, at.toISOString(), fresh[0]!, at).ok).toBe(true)
  })
})

describe('resetting the second step', () => {
  it('is the Träger\'s only: the Leitung may not, even for a Leitung account it manages', () => {
    const provider = addUser(db, 'traeger', 'provider')
    const chef = addUser(db, 'chefin', 'admin')
    const leitung = addUser(db, 'leitung', 'admin')
    setUp(leitung)
    expect(errorCode(() => resetTwoFactor(db, chef, leitung.id))).toBe('provider_only')
    const before = row(leitung.id).sessionVersion
    resetTwoFactor(db, provider, leitung.id)
    const after = row(leitung.id)
    expect(after.totpSecret).toBeNull()
    expect(after.sessionVersion).toBe(before + 1)
    expect(db.select().from(twoFactorRecoveryCodes).where(eq(twoFactorRecoveryCodes.userId, leitung.id)).all()).toEqual([])
    // Set up again at the next sign-in, without the period.
    setDeadline('2099-12-31')
    expect(getActiveUser(db, leitung.id)!.twoFactor).toBe('required')
    expect(login(db, 'leitung', TEST_PASSWORD).ok).toBe(true)
    expect(errorCode(() => resetTwoFactor(db, provider, leitung.id))).toBe('two_factor_off')
  })

  it('keeps it required for a Mitarbeiter who had chosen it', () => {
    const provider = addUser(db, 'traeger', 'provider')
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    setUp(anna)
    resetTwoFactor(db, provider, anna.id)
    expect(getActiveUser(db, anna.id)!.twoFactor).toBe('required')
  })

  it('is part of the operator\'s emergency access (ADMIN_RESET_PASSWORD)', () => {
    const provider = addUser(db, 'traeger', 'provider')
    setUp(provider)
    expect(resetAdminFromEnv(db, 'traeger', 'notfall-passwort-1', NOW)).toBe('applied')
    expect(row(provider.id)).toMatchObject({ totpSecret: null, twoFactorGrace: false, mustChangePassword: true })
    expect(resetAdminFromEnv(db, 'traeger', 'kurz-11-zch')).toBe('invalid')
    // In the Zugriffsprotokoll, as the operator.
    const logged = db.select().from(accessLog).where(eq(accessLog.actorName, 'Betreiber (ADMIN_RESET_PASSWORD)')).all()
    expect(logged.map(entry => entry.action).sort()).toEqual(['access.passwordReset', 'access.twoFactorReset'])
    expect(db.select().from(appSettings).where(eq(appSettings.key, ADMIN_RESET_KEY)).get()!.value).not.toContain('notfall')
  })

  it('applies the operator\'s emergency access only once per value, however often the server restarts', () => {
    const provider = addUser(db, 'traeger', 'provider')
    expect(resetAdminFromEnv(db, 'traeger', 'notfall-passwort-1', NOW)).toBe('applied')
    // The Träger changed the password and set the second step up again; the line stayed in .env.
    db.update(users).set({ mustChangePassword: false }).where(eq(users.id, provider.id)).run()
    setUp(provider)
    expect(resetAdminFromEnv(db, 'traeger', 'notfall-passwort-1', NOW)).toBe('unchanged')
    expect(row(provider.id)).toMatchObject({ mustChangePassword: false })
    expect(row(provider.id).totpSecret).not.toBeNull()
    // A new value is a new emergency.
    expect(resetAdminFromEnv(db, 'traeger', 'notfall-passwort-2', NOW)).toBe('applied')
    expect(row(provider.id)).toMatchObject({ totpSecret: null, mustChangePassword: true })
  })

  it('goes with the account when the employee\'s data are deleted', () => {
    const employee = addEmployee(db, 'Lena')
    const leitung = addUser(db, 'leitung', 'admin', employee)
    setUp(leitung)
    expect(db.select().from(twoFactorRecoveryCodes).all()).toHaveLength(10)
    db.transaction(tx => deleteImmediateData(tx, employee))
    expect(db.select().from(users).where(eq(users.id, leitung.id)).get()).toBeUndefined()
    expect(db.select().from(twoFactorRecoveryCodes).all()).toEqual([])
  })

  it('shows the state on the users page', () => {
    const provider = addUser(db, 'traeger', 'provider')
    const leitung = addUser(db, 'leitung', 'admin')
    setUp(leitung)
    expect(listUsers(db, provider).find(user => user.id === leitung.id)!.twoFactor).toBe('on')
  })
})

describe('the session version', () => {
  it('rises with the own password change, a password reset, the deactivation and „Auf allen anderen Geräten abmelden“', () => {
    const provider = addUser(db, 'traeger', 'provider')
    const employee = addEmployee(db, 'Anna')
    const anna = addUser(db, 'anna', 'observer', employee)
    const version = () => row(anna.id).sessionVersion
    expect(version()).toBe(0)
    expect(changePassword(db, anna.id, TEST_PASSWORD, 'ein-neues-passwort')).toBe(1)
    resetPassword(db, provider, anna.id, 'noch-ein-passwort')
    expect(version()).toBe(2)
    expect(bumpSessionVersion(db, anna.id)).toBe(3)
    updateUser(db, provider, anna.id, { role: 'observer', employeeId: employee, active: true })
    expect(version()).toBe(3)
    updateUser(db, provider, anna.id, { role: 'observer', employeeId: employee, active: false })
    expect(version()).toBe(4)
  })

  it('ends a session signed in with an older version; a session from before the version counts as 0', () => {
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    const loggedInAt = NOW.toISOString()
    expect(sessionEnd(getActiveUser(db, anna.id)!, { loggedInAt }, NOW)).toBeNull()
    bumpSessionVersion(db, anna.id)
    const user = getActiveUser(db, anna.id)!
    expect(sessionEnd(user, { loggedInAt }, NOW)).toBe('session_revoked')
    expect(sessionEnd(user, { loggedInAt, sessionVersion: 0 }, NOW)).toBe('session_revoked')
    expect(sessionEnd(user, { loggedInAt, sessionVersion: 1 }, NOW)).toBeNull()
    expect(sessionEnd(user, { loggedInAt: '2026-10-01T00:00:00.000Z', sessionVersion: 1 }, NOW)).toBe('session_expired')
  })
})

describe('the sign-out after an hour without activity', () => {
  it('applies to Träger, Leitung and anyone who opens child records or personnel files with the own account', () => {
    expect(getActiveUser(db, addUser(db, 'traeger', 'provider').id)!.idleLogout).toBe(true)
    expect(getActiveUser(db, addUser(db, 'leitung', 'admin').id)!.idleLogout).toBe(true)
    // The Gruppenleitung reads its group's child records with the own account (children.ownAccount).
    expect(getActiveUser(db, addUser(db, 'gl', 'group_lead', addEmployee(db, 'Gina')).id)!.idleLogout).toBe(true)
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    expect(getActiveUser(db, anna.id)!.idleLogout).toBe(false)
    expect(getActiveUser(db, addUser(db, 'tablet', 'terminal').id)!.idleLogout).toBe(false)
    // A Mitarbeiter given the personnel files.
    saveBundleOverride(db, anna.id, 'employeesView', 'grant', null)
    expect(getActiveUser(db, anna.id)!.idleLogout).toBe(true)
    expect(idleLogoutApplies('terminal', () => true)).toBe(false)
  })

  it('ends the session an hour after the last activity; an old session without one starts counting now', () => {
    const user = { idleLogout: true }
    const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)
    const session = { loggedInAt: NOW.toISOString(), lastActiveAt: at(30).toISOString() }
    expect(sessionIdle(user, session, at(30 + IDLE_LOGOUT_MINUTES))).toBe(false)
    expect(sessionIdle(user, session, at(31 + IDLE_LOGOUT_MINUTES))).toBe(true)
    // A session from before the update has no activity yet: not idle, its next request stores one.
    expect(sessionIdle(user, { loggedInAt: NOW.toISOString() }, at(61))).toBe(false)
    expect(activityDue({ role: 'admin' }, { loggedInAt: NOW.toISOString() }, at(61))).toBe(true)
    expect(sessionIdle({ idleLogout: false }, session, at(600))).toBe(false)
  })

  it('writes the activity at most once a minute, for every own account (not the tablet)', () => {
    const session = { loggedInAt: NOW.toISOString(), lastActiveAt: NOW.toISOString() }
    expect(activityDue({ role: 'admin' }, session, later(59))).toBe(false)
    expect(activityDue({ role: 'admin' }, session, later(60))).toBe(true)
    // Also without the idle logout: an account that gains it later is measured from its last real activity.
    expect(activityDue({ role: 'observer' }, session, later(60))).toBe(true)
    expect(activityDue({ role: 'terminal' }, session, later(600))).toBe(false)
  })

  it('keeps the session that raised the version itself valid with its older cookie, and only that one', () => {
    const user = { ...getActiveUser(db, addUser(db, 'leitung', 'admin').id)!, sessionVersion: 3, ...keepFields('eigene-sitzung', NOW) }
    const times = { loggedInAt: NOW.toISOString(), lastActiveAt: NOW.toISOString(), sessionVersion: 2 }
    expect(sessionEnd(user, { ...times, id: 'eigene-sitzung' }, later(1))).toBeNull()
    expect(sessionEnd(user, { ...times, id: 'andere-sitzung' }, later(1))).toBe('session_revoked')
    expect(sessionEnd({ ...user, sessionKeepId: null }, { ...times, id: 'eigene-sitzung' }, later(1))).toBe('session_revoked')
  })

  it('keeps it only for two minutes after the raise, and only with the version directly before', () => {
    expect(SESSION_KEEP_SECONDS).toBe(120)
    const user = { ...getActiveUser(db, addUser(db, 'leitung', 'admin').id)!, sessionVersion: 3, ...keepFields('eigene-sitzung', NOW) }
    const own = { id: 'eigene-sitzung', loggedInAt: NOW.toISOString(), lastActiveAt: NOW.toISOString(), sessionVersion: 2 }
    expect(sessionEnd(user, own, later(119))).toBeNull()
    expect(sessionEnd(user, own, later(120))).toBe('session_revoked')
    expect(sessionEnd(user, own, later(180))).toBe('session_revoked')
    expect(sessionEnd(user, { ...own, sessionVersion: 1 }, later(1))).toBe('session_revoked')
    expect(sessionEnd({ ...user, sessionKeepUntil: null }, own, later(1))).toBe('session_revoked')
    // With the current version it holds as any session does.
    expect(sessionEnd(user, { ...own, sessionVersion: 3 }, later(180))).toBeNull()
  })

  it('notes the kept session with its deadline when the own account raises the version, and forgets it otherwise', () => {
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    bumpSessionVersion(db, anna.id, 'eigene-sitzung', NOW)
    expect(row(anna.id)).toMatchObject({ sessionKeepId: 'eigene-sitzung', sessionKeepUntil: later(120).toISOString() })
    resetPassword(db, addUser(db, 'traeger', 'provider'), anna.id, 'ein ganz neues Passwort')
    expect(row(anna.id)).toMatchObject({ sessionKeepId: null, sessionKeepUntil: null })
  })
})

describe('the client address for the limit of failed sign-ins', () => {
  it('is the connection\'s own one without a proxy: X-Forwarded-For is ignored, any client could send it', () => {
    expect(clientAddress('192.168.1.20', '203.0.113.5', 0)).toBe('192.168.1.20')
    expect(clientAddress(undefined, '203.0.113.5', 0)).toBe('unknown')
  })

  it('behind n proxies is the n-th entry of X-Forwarded-For from the right, never what the client put in front', () => {
    expect(clientAddress('172.18.0.3', '203.0.113.5', 1)).toBe('203.0.113.5')
    expect(clientAddress('172.18.0.3', '1.2.3.4, 203.0.113.5', 1)).toBe('203.0.113.5')
    expect(clientAddress('172.18.0.3', ['1.2.3.4', '203.0.113.5,  198.51.100.1'], 1)).toBe('198.51.100.1')
    expect(clientAddress('172.18.0.3', '1.2.3.4, 203.0.113.5, 198.51.100.1', 2)).toBe('203.0.113.5')
    // Fewer entries than proxies (the request did not pass all of them), or none: the connection's address.
    expect(clientAddress('172.18.0.3', '203.0.113.5', 2)).toBe('172.18.0.3')
    expect(clientAddress('172.18.0.3', undefined, 1)).toBe('172.18.0.3')
    expect(clientAddress('172.18.0.3', ' , ', 1)).toBe('172.18.0.3')
  })
})

describe('passwords', () => {
  it('need 12 characters when new; older shorter ones still sign in', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(12)
    expect(errorCode(() => assertPasswordStrength('elf-zeichen'))).toBe('password_too_short')
    expect(errorCode(() => assertPasswordStrength('zwoelf-zeich'))).toBeNull()
    const provider = addUser(db, 'traeger', 'provider')
    expect(errorCode(() => createUser(db, provider, { username: 'x', password: 'elf-zeichen', role: 'admin', employeeId: null })))
      .toBe('password_too_short')
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    expect(errorCode(() => changePassword(db, anna.id, TEST_PASSWORD, 'elf-zeichen'))).toBe('password_too_short')
    expect(errorCode(() => resetPassword(db, provider, anna.id, 'elf-zeichen'))).toBe('password_too_short')
  })

  it('replace a hash of the older cost after the right password', () => {
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    const salt = randomBytes(16)
    const legacy = `scrypt$${salt.toString('base64')}$${scryptSync('kurz', salt, 64).toString('base64')}`
    db.update(users).set({ passwordHash: legacy }).where(eq(users.id, anna.id)).run()
    expect(login(db, 'anna', 'falsch').ok).toBe(false)
    expect(row(anna.id).passwordHash).toBe(legacy)
    expect(login(db, 'anna', 'kurz').ok).toBe(true)
    expect(row(anna.id).passwordHash).toMatch(/^scrypt\$ln=17,r=8,p=1\$/)
    expect(login(db, 'anna', 'kurz').ok).toBe(true)
  })

  it('keep the tablet PINs at the older cost (N = 2^14), and bring a PIN hashed with the higher one back to it', () => {
    const anna = addEmployee(db, 'Anna')
    const salt = randomBytes(16)
    const legacy = ['scrypt', salt.toString('base64'), scryptSync('284719', salt, 64).toString('base64')].join('$')
    db.update(employees).set({ pinHash: legacy }).where(eq(employees.id, anna)).run()
    verifyEmployeePin(db, anna, '284719', NOW)
    const pinHash = () => db.select({ pinHash: employees.pinHash }).from(employees).where(eq(employees.id, anna)).get()!.pinHash!
    // Same cost: the older format stays.
    expect(pinHash()).toBe(legacy)
    db.update(employees).set({ pinHash: hashPassword('284719') }).where(eq(employees.id, anna)).run()
    expect(pinHash()).toMatch(/^scrypt\$ln=17,/)
    verifyEmployeePin(db, anna, '284719', NOW)
    expect(pinHash()).toMatch(/^scrypt\$ln=14,r=8,p=1\$/)
    expect(verifyPassword('284719', pinHash())).toBe(true)
    expect(hashPin('123456')).toMatch(/^scrypt\$ln=14,r=8,p=1\$/)
  })

  it('cost the same work for an unknown user name or a deactivated account', () => {
    addUser(db, 'leitung', 'admin')
    login(db, 'nobody', 'warm-up')
    let start = performance.now()
    expect(login(db, 'leitung', 'falsch').ok).toBe(false)
    const known = performance.now() - start
    start = performance.now()
    expect(login(db, 'nobody', 'falsch').ok).toBe(false)
    const unknown = performance.now() - start
    expect(unknown).toBeGreaterThan(known / 3)
  })
})

describe('the Zugriffsprotokoll', () => {
  it('names the new actions in German', async () => {
    const { ACCESS_ACTION_LABELS } = await import('../../shared/domain/accessLog')
    expect(ACCESS_ACTION_LABELS['access.twoFactorSetUp']).toBe('Zweiten Anmeldeschritt eingerichtet')
    expect(ACCESS_ACTION_LABELS['access.twoFactorReset']).toBe('Zweiten Anmeldeschritt zurückgesetzt')
    expect(ACCESS_ACTION_LABELS['access.recoveryLogin']).toBe('Anmeldung mit Wiederherstellungs-Code')
    expect(ACCESS_ACTION_LABELS['access.recoveryCodes']).toBe('Neue Wiederherstellungs-Codes erstellt')
    expect(ACCESS_ACTION_LABELS['access.signOutOthers']).toBe('Auf allen anderen Geräten abgemeldet')
  })
})
