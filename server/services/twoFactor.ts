import { createHash, randomInt } from 'node:crypto'
import { and, count, eq, isNull } from 'drizzle-orm'
import { todayIso } from '../../shared/domain/dates'
import { RECOVERY_CODE_COUNT, twoFactorPossible, twoFactorRequiredRole, type TwoFactorStatus } from '../../shared/domain/loginSecurity'
import type { IsoDate } from '../../shared/domain/types'
import type { SessionUser, TwoFactorSetupDto, TwoFactorStateDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { appSettings, twoFactorRecoveryCodes, users } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { qrCodeSvg } from '../lib/qrCode'
import { keepFields } from '../lib/session'
import { openSecret, sealSecret } from '../lib/secretBox'
import { newTotpSecret, normalizeTotpInput, otpauthUrl, verifyTotp } from '../lib/totp'
import { clearFailures, countFailure, isLocked, lockCode } from './loginAttempts'

/**
 * „Zweiter Anmeldeschritt“ (shared/domain/loginSecurity.ts): after the password, a 6-digit code from an authenticator
 * app (TOTP, server/lib/totp.ts) or once each one of ten Wiederherstellungs-Codes. Required for the Träger and the Leitung
 * (the accounts that existed at the update have until app_settings `two_factor_deadline`), possible for every other own
 * account (then required for it too), never for the tablet. Only the Träger resets it (lost phone); the operator's
 * emergency access (ADMIN_RESET_PASSWORD, server/db/seed.ts) resets it as well.
 */

type UserRow = typeof users.$inferSelect

/**
 * Whether the second step is switched on for this installation: NUXT_TWO_FACTOR=on. Off by default (the Träger asked to
 * switch it off for now): then every account signs in with the password alone, no banner, no setup. Secrets and
 * Wiederherstellungs-Codes already set up stay stored, so switching it on again needs no new setup.
 */
export function twoFactorEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NUXT_TWO_FACTOR === 'on'
}

/** The key in app_settings: the last day of the transition period, written once by migration 0170. */
export const TWO_FACTOR_DEADLINE_KEY = 'two_factor_deadline'

export function twoFactorDeadline(db: Db): IsoDate | null {
  const value = db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, TWO_FACTOR_DEADLINE_KEY)).get()?.value
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value as IsoDate : null
}

/** The account's second step on `today` (see TwoFactorStatus). */
export function twoFactorStatusOf(
  row: Pick<UserRow, 'role' | 'totpSecret' | 'twoFactorOptIn' | 'twoFactorGrace'>, deadline: IsoDate | null, today: IsoDate,
): TwoFactorStatus {
  if (!twoFactorEnabled() || !twoFactorPossible(row.role)) return 'off'
  if (row.totpSecret) return 'on'
  if (!twoFactorRequiredRole(row.role) && !row.twoFactorOptIn) return 'off'
  return row.twoFactorGrace && deadline !== null && today <= deadline ? 'due' : 'required'
}

function userRow(db: Db, userId: number): UserRow {
  const row = db.select().from(users).where(eq(users.id, userId)).get()
  if (!row) throw new ServiceError(404, 'user_not_found')
  return row
}

function recoveryCodesLeft(db: Db, userId: number): number {
  return db.select({ value: count() }).from(twoFactorRecoveryCodes)
    .where(and(eq(twoFactorRecoveryCodes.userId, userId), isNull(twoFactorRecoveryCodes.usedAt))).get()!.value
}

/** The state for the own account page. */
export function twoFactorState(db: Db, userId: number, today: IsoDate = todayIso()): TwoFactorStateDto {
  const row = userRow(db, userId)
  const deadline = twoFactorDeadline(db)
  const status = twoFactorStatusOf(row, deadline, today)
  return {
    status, deadline: status === 'due' ? deadline : null, since: row.totpSecret ? row.twoFactorSince : null,
    recoveryCodesLeft: row.totpSecret ? recoveryCodesLeft(db, userId) : 0, possible: twoFactorEnabled() && twoFactorPossible(row.role),
  }
}

// ------------------------------------------------------------------------------------------------- Wiederherstellungs-Codes

/** Crockford's base32 alphabet: no I, L, O, U, so nothing is mistaken for 1 or 0 on paper. */
const RECOVERY_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'
const RECOVERY_LENGTH = 10

/** A new code, „xxxxx-xxxxx“ (50 random bits). */
function newRecoveryCode(): string {
  let code = ''
  for (let i = 0; i < RECOVERY_LENGTH; i++) code += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]
  return `${code.slice(0, 5)}-${code.slice(5)}`
}

/** A code as typed: case, spaces and dashes do not matter, O counts as 0 and I/L as 1. Null when it cannot be one. */
export function normalizeRecoveryCode(input: string): string | null {
  const clean = input.toLowerCase().replace(/[\s-]/g, '').replace(/o/g, '0').replace(/[il]/g, '1')
  return clean.length === RECOVERY_LENGTH && [...clean].every(char => RECOVERY_ALPHABET.includes(char)) ? clean : null
}

/** SHA-256 of the normalized code: the codes are random (50 bits) and need the password besides, so no slow hash. */
function recoveryHash(normalized: string): string {
  return createHash('sha256').update(normalized).digest('hex')
}

/** Replaces the account's codes by RECOVERY_CODE_COUNT new ones and returns them (the only time they are shown). */
function replaceRecoveryCodes(db: Db, userId: number, now: Date): string[] {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode)
  db.delete(twoFactorRecoveryCodes).where(eq(twoFactorRecoveryCodes.userId, userId)).run()
  db.insert(twoFactorRecoveryCodes).values(codes.map(code => ({
    userId, codeHash: recoveryHash(normalizeRecoveryCode(code)!), createdAt: now.toISOString(),
  }))).run()
  return codes
}

// ------------------------------------------------------------------------------------------------------------- checking

/**
 * Checks the second step's input of the account and uses it up: six digits are the app's code (a step counts once, see
 * verifyTotp), anything else a Wiederherstellungs-Code (each once). 'app' / 'recovery' when it fits, null otherwise.
 * Counting the failure is the caller's (the sign-in and „Neue Codes erstellen“ count it like a wrong password).
 */
export function useSecondStep(db: Db, row: UserRow, input: string, now: Date, options: { allowRecovery?: boolean } = {}): 'app' | 'recovery' | null {
  if (!row.totpSecret) return null
  if (normalizeTotpInput(input) !== null) {
    const secret = openSecret(row.totpSecret)
    const step = secret === null ? null : verifyTotp(secret, input, now, row.totpLastStep)
    if (step === null) return null
    // Only a later step: two requests with the same code at once cannot both pass.
    const updated = db.update(users).set({ totpLastStep: step })
      .where(and(eq(users.id, row.id), row.totpLastStep === null ? isNull(users.totpLastStep) : eq(users.totpLastStep, row.totpLastStep))).run()
    return updated.changes === 1 ? 'app' : null
  }
  if (options.allowRecovery === false) return null
  const normalized = normalizeRecoveryCode(input)
  if (normalized === null) return null
  const used = db.update(twoFactorRecoveryCodes).set({ usedAt: now.toISOString() }).where(and(
    eq(twoFactorRecoveryCodes.userId, row.id), eq(twoFactorRecoveryCodes.codeHash, recoveryHash(normalized)),
    isNull(twoFactorRecoveryCodes.usedAt),
  )).run()
  return used.changes === 1 ? 'recovery' : null
}

// --------------------------------------------------------------------------------------------------------------- setup

/**
 * „Zweiten Anmeldeschritt einrichten“, first part: a new secret (kept, encrypted, until a code confirms it) with its QR
 * code and the text for typing it by hand. Never for the tablet (403 forbidden); once set up, 409 two_factor_on (the
 * Träger resets it first).
 */
export function startTwoFactorSetup(db: Db, user: Pick<SessionUser, 'id'>): TwoFactorSetupDto {
  const row = userRow(db, user.id)
  if (!twoFactorEnabled() || !twoFactorPossible(row.role)) throw new ServiceError(403, 'forbidden')
  if (row.totpSecret) throw new ServiceError(409, 'two_factor_on')
  const secret = newTotpSecret()
  db.update(users).set({ totpPendingSecret: sealSecret(secret) }).where(eq(users.id, row.id)).run()
  const url = otpauthUrl(row.username, secret)
  return { qrSvg: qrCodeSvg(url, 'QR-Code für die Authenticator-App'), secret, otpauthUrl: url }
}

/**
 * Second part: the first code from the app confirms the secret; from then on every sign-in asks for a code. Returns the
 * ten Wiederherstellungs-Codes (shown once). 400 two_factor_no_setup without a started setup, 400 code_invalid for a
 * wrong code (counted like a wrong password; 429 login_locked once the account is locked). A Gruppenleitung or
 * Mitarbeiter account keeps it required from now on (twoFactorOptIn).
 *
 * Every other session of the account ends (the session version rises): a session signed in with the password alone –
 * before the step was set up, in the transition period or while the setup was due – must not become a full one now
 * (whoever only knows the password could otherwise wait for the setup). `keepSessionId`: the session that sets it up
 * and goes on (see bumpSessionVersion). Returns the codes and the new session version.
 */
export function confirmTwoFactorSetup(
  db: Db, user: Pick<SessionUser, 'id'>, code: string, now: Date = new Date(), keepSessionId: string | null = null,
): { codes: string[]; sessionVersion: number } {
  const row = userRow(db, user.id)
  if (!twoFactorEnabled() || !twoFactorPossible(row.role)) throw new ServiceError(403, 'forbidden')
  if (row.totpSecret) throw new ServiceError(409, 'two_factor_on')
  if (isLocked(row, now)) throw new ServiceError(429, lockCode(row, now))
  const secret = row.totpPendingSecret ? openSecret(row.totpPendingSecret) : null
  if (secret === null) throw new ServiceError(400, 'two_factor_no_setup')
  const step = verifyTotp(secret, code, now)
  if (step === null) {
    if (countFailure(db, row, now, { code: true }) === 'lockedNow') throw new ServiceError(429, lockCode(userRow(db, row.id), now))
    throw new ServiceError(400, 'code_invalid')
  }
  return db.transaction((tx) => {
    const sessionVersion = tx.select({ version: users.sessionVersion }).from(users).where(eq(users.id, row.id)).get()!.version + 1
    tx.update(users).set({
      totpSecret: row.totpPendingSecret, totpPendingSecret: null, totpLastStep: step, twoFactorSince: now.toISOString(),
      twoFactorOptIn: row.twoFactorOptIn || !twoFactorRequiredRole(row.role), failedLogins: 0, lockedUntil: null, codeLockLevel: 0,
      codeFailedInRound: false, sessionVersion, ...keepFields(keepSessionId, now),
    }).where(eq(users.id, row.id)).run()
    return { codes: replaceRecoveryCodes(tx, row.id, now), sessionVersion }
  })
}

/**
 * „Neue Wiederherstellungs-Codes erstellen“: needs a current code of the app (not a Wiederherstellungs-Code); the old
 * codes stop working. 409 two_factor_off when the step is not set up, 400 code_invalid / 429 login_locked as above.
 */
export function renewRecoveryCodes(db: Db, user: Pick<SessionUser, 'id'>, code: string, now: Date = new Date()): string[] {
  const row = userRow(db, user.id)
  if (!row.totpSecret) throw new ServiceError(409, 'two_factor_off')
  if (isLocked(row, now)) throw new ServiceError(429, lockCode(row, now))
  if (useSecondStep(db, row, code, now, { allowRecovery: false }) === null) {
    if (countFailure(db, row, now, { code: true }) === 'lockedNow') throw new ServiceError(429, lockCode(userRow(db, row.id), now))
    throw new ServiceError(400, 'code_invalid')
  }
  clearFailures(db, row.id)
  return db.transaction(tx => replaceRecoveryCodes(tx, row.id, now))
}

/**
 * Resets the account's second step (lost phone): secret and codes go, the account sets it up again at its next sign-in
 * (no transition period), and every session of it ends (session version). The caller checks who may (the Träger).
 */
export function clearTwoFactor(db: Db, userId: number): void {
  db.transaction((tx) => {
    tx.delete(twoFactorRecoveryCodes).where(eq(twoFactorRecoveryCodes.userId, userId)).run()
    const row = tx.select({ version: users.sessionVersion }).from(users).where(eq(users.id, userId)).get()
    if (!row) return
    tx.update(users).set({
      totpSecret: null, totpPendingSecret: null, totpLastStep: null, twoFactorSince: null, twoFactorGrace: false,
      sessionVersion: row.version + 1, ...keepFields(null),
    }).where(eq(users.id, userId)).run()
  })
}
