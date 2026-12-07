import { eq } from 'drizzle-orm'
import { isTrivialPin, isValidPin } from '../../shared/domain/pin'
import type { SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import { employees } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { verifyOwnPassword } from './auth'
import { setPin } from './terminal'

export interface OwnPinInput {
  currentPassword: string
  pin: string
  pinRepeat: string
}

/**
 * „Meine Tablet-PIN ändern“ (Meins → Passwort ändern): the signed-in account sets the PIN of its own employee record,
 * never anyone else's. The password comes first and counts like a sign-in (verifyOwnPassword), so the form cannot be
 * used to guess it. Then the two entries must match (pin_mismatch), be six digits (pin_format) and not be trivial
 * (pin_trivial, only here – the office keeps setting any six digits). There is deliberately no check whether another
 * person uses the same PIN: a refusal would tell that someone does (the tablet asks for the person first, so equal PINs
 * do no harm). setPin then works as when the office sets a PIN: hashed, the PIN lock ended, the person's running tablet
 * unlocks (child records, „Dienstplan bearbeiten“, signing) ended – in the employee's home facility, whatever facility
 * the account looks at.
 */
export function changeOwnPin(db: Db, user: SessionUser, input: OwnPinInput, now: Date = new Date()): void {
  if (user.employeeId === null) throw new ServiceError(403, 'no_employee')
  verifyOwnPassword(db, user.id, input.currentPassword, now)
  if (input.pin !== input.pinRepeat) throw new ServiceError(400, 'pin_mismatch')
  if (!isValidPin(input.pin)) throw new ServiceError(400, 'pin_format')
  if (isTrivialPin(input.pin)) throw new ServiceError(400, 'pin_trivial')
  const employee = db.select({ facilityId: employees.facilityId }).from(employees).where(eq(employees.id, user.employeeId)).get()
  if (!employee) throw new ServiceError(403, 'no_employee')
  setPin(db, employee.facilityId, user.employeeId, input.pin)
}
