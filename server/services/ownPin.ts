import { eq } from 'drizzle-orm'
import { isTrivialPin, isValidPin } from '../../shared/domain/pin'
import type { OwnPinStatusDto, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import { employees } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { verifyOwnPassword } from './auth'
import { clearPinEndingUnlocks, setPin } from './terminal'

export interface OwnPinInput {
  currentPassword: string
  pin: string
  pinRepeat: string
}

export interface OwnPinResetInput {
  currentPassword: string
}

/** The id of the account's own employee record; 403 no_employee for an account without one. */
function ownEmployeeId(user: SessionUser): number {
  if (user.employeeId === null) throw new ServiceError(403, 'no_employee')
  return user.employeeId
}

/** The own employee record's home facility (where its PIN is managed) and PIN hash; 403 no_employee if it is gone. */
function ownEmployee(db: Db, employeeId: number) {
  const employee = db.select({ facilityId: employees.facilityId, pinHash: employees.pinHash }).from(employees)
    .where(eq(employees.id, employeeId)).get()
  if (!employee) throw new ServiceError(403, 'no_employee')
  return employee
}

/**
 * „Meine Tablet-PIN“: only whether the own employee record has a PIN („PIN ist gesetzt“ / „Noch keine PIN“) – nothing
 * about a lock, wrong tries or the PIN itself.
 */
export function ownPinStatus(db: Db, user: SessionUser): OwnPinStatusDto {
  return { hasPin: ownEmployee(db, ownEmployeeId(user)).pinHash !== null }
}

/**
 * „Meine Tablet-PIN“ → „PIN speichern“ (Meins → Passwort ändern): the signed-in account sets the PIN of its own
 * employee record, never anyone else's. The password comes first and counts like a sign-in (verifyOwnPassword), so the
 * form cannot be used to guess it. Then the two entries must match (pin_mismatch), be six digits (pin_format) and not be
 * trivial (pin_trivial, only here – the office keeps setting any six digits). There is deliberately no check whether
 * another person uses the same PIN: a refusal would tell that someone does (the tablet asks for the person first, so
 * equal PINs do no harm). setPin then works as when the office sets a PIN: hashed, the PIN lock ended, the person's
 * running tablet unlocks (child records, „Dienstplan bearbeiten“, signing) ended – in the employee's home facility,
 * whatever facility the account looks at.
 */
export function changeOwnPin(db: Db, user: SessionUser, input: OwnPinInput, now: Date = new Date()): void {
  const employeeId = ownEmployeeId(user)
  verifyOwnPassword(db, user.id, input.currentPassword, now)
  if (input.pin !== input.pinRepeat) throw new ServiceError(400, 'pin_mismatch')
  if (!isValidPin(input.pin)) throw new ServiceError(400, 'pin_format')
  if (isTrivialPin(input.pin)) throw new ServiceError(400, 'pin_trivial')
  setPin(db, ownEmployee(db, employeeId).facilityId, employeeId, input.pin)
}

/**
 * „Meine Tablet-PIN“ → „PIN zurücksetzen“: deletes the PIN of the own employee record after the own password (counted
 * like a sign-in, the same protection as for setting it). Like deleting the PIN in the office the person then is no
 * longer on the tablet list and the office list shows „PIN fehlt“; the PIN lock is cleared and, as with a new PIN, the
 * person's running tablet unlocks end. Without a PIN there is nothing to delete, which is fine.
 */
export function resetOwnPin(db: Db, user: SessionUser, input: OwnPinResetInput, now: Date = new Date()): void {
  const employeeId = ownEmployeeId(user)
  verifyOwnPassword(db, user.id, input.currentPassword, now)
  clearPinEndingUnlocks(db, ownEmployee(db, employeeId).facilityId, employeeId)
}
