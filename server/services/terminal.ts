import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import { MAX_PIN_ATTEMPTS, PIN_LOCK_MINUTES, PIN_PERMANENT_LOCK_LEVEL, isValidPin, pinLockCode, pinLockState } from '../../shared/domain/pin'
import { isEmployedOn } from '../../shared/domain/targets'
import { nowInBerlin } from '../../shared/domain/timeRecords'
import type { StampAction, TerminalPersonDto, TimeRecordDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { employees, entries, hygieneSessions, signUnlocks, terminalUnlocks, timeRecords } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { hashPin, needsRehash, prepareHash, prepareVerify, verifyPassword } from '../lib/password'
import { logPinLock } from './accessLog'
import { activeTrackingFrom } from './appSettings'
import { pairedFacilityIds } from './helpoutPairs'
import { loadEmployee, loadEmployees } from './queries'
import { stamp } from './timeTracking'

/** Everything back to "no wrong try": a right PIN, a new PIN, a cleared PIN and the managers' unlock. */
const PIN_RESET = { pinFailed: 0, pinLockedUntil: null, pinLockLevel: 0 }

/**
 * The employee, if it belongs to the facility; otherwise employee_not_found (other facilities stay unconfirmed).
 * Home staff only: PINs are managed by the home facility, helpers included.
 */
function findEmployee(db: Db, facilityId: number, employeeId: number) {
  const employee = db.select().from(employees)
    .where(and(eq(employees.id, employeeId), eq(employees.facilityId, facilityId))).get()
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  return employee
}

/**
 * Sets the PIN (exactly six digits, pin_format otherwise); a new PIN also ends every PIN lock and the person's running
 * unlocks at every tablet (child records, „Dienstplan bearbeiten“, signing): a PIN changed because someone saw it must
 * not leave a session open that was opened with the old one.
 */
export function setPin(db: Db, facilityId: number, employeeId: number, pin: string): void {
  findEmployee(db, facilityId, employeeId)
  if (!isValidPin(pin)) throw new ServiceError(400, 'pin_format')
  replacePin(db, employeeId, hashPin(pin))
}

/**
 * Deletes the PIN – the office's „PIN entfernen“ and the own „PIN zurücksetzen“ (server/services/ownPin.ts) alike: the
 * lock ends and, as with a new PIN, so do the person's running unlocks at every tablet; nothing opened with the deleted
 * PIN stays open (the tablet would otherwise only drop them on its next check of the tablet list).
 */
export function clearPin(db: Db, facilityId: number, employeeId: number): void {
  findEmployee(db, facilityId, employeeId)
  replacePin(db, employeeId, null)
}

/** The new PIN hash (null = none) with the lock reset, and the person's tablet unlocks ended, in one transaction. */
function replacePin(db: Db, employeeId: number, pinHash: string | null): void {
  db.transaction((tx) => {
    tx.update(employees).set({ pinHash, ...PIN_RESET }).where(eq(employees.id, employeeId)).run()
    tx.delete(terminalUnlocks).where(eq(terminalUnlocks.employeeId, employeeId)).run()
    tx.delete(signUnlocks).where(eq(signUnlocks.employeeId, employeeId)).run()
    tx.delete(hygieneSessions).where(eq(hygieneSessions.employeeId, employeeId)).run()
  })
}

/** The managers' „PIN freischalten“: ends a lock (also the lasting one) and starts the escalation again at 15 minutes. */
export function unlockPin(db: Db, facilityId: number, employeeId: number): void {
  findEmployee(db, facilityId, employeeId)
  db.update(employees).set(PIN_RESET).where(eq(employees.id, employeeId)).run()
}

/**
 * Ids of the employees planned in the facility's helper column (help-out entry) on the date whose home facility is
 * paired with it (server/services/helpoutPairs.ts): a help-out without the pair stays in the plan but gives no access
 * here (tablet list, unlocking the children, stamping).
 */
export function helperIdsOn(db: Db, facilityId: number, date: string): number[] {
  const paired = pairedFacilityIds(db, facilityId)
  return [...new Set(db.select({ employeeId: entries.employeeId, home: employees.facilityId }).from(entries)
    .innerJoin(employees, eq(entries.employeeId, employees.id))
    .where(and(eq(entries.helpFacilityId, facilityId), eq(entries.date, date))).all()
    .filter(row => paired.has(row.home)).map(row => row.employeeId))]
}

/**
 * People shown on the facility's tablet: employed today and with a PIN; clockedIn = open record today.
 * Helpers with a help-out entry in the facility today are listed after the own staff, when their home facility tracks
 * time today (their records live there; otherwise stamping would be refused).
 */
export function terminalStatus(db: Db, facilityId: number, now: Date = new Date()): TerminalPersonDto[] {
  const { date } = nowInBerlin(now)
  const helpers = helperIdsOn(db, facilityId, date).flatMap(id => loadEmployee(db, id) ?? [])
    .filter(helper => helper.facilityId !== facilityId && activeTrackingFrom(db, helper.facilityId, date) !== null)
  const staff = [...loadEmployees(db, facilityId), ...helpers]
  const withPin = new Set(staff.length === 0
    ? []
    : db.select({ id: employees.id }).from(employees)
        .where(and(inArray(employees.id, staff.map(employee => employee.id)), isNotNull(employees.pinHash))).all()
        .map(row => row.id))
  const open = new Set(db.select().from(timeRecords)
    .where(and(eq(timeRecords.date, date), isNull(timeRecords.end))).all().map(record => record.employeeId))
  return staff
    .filter(employee => withPin.has(employee.id) && isEmployedOn(employee.info, date))
    .map(employee => ({ employeeId: employee.id, name: employee.name, clockedIn: open.has(employee.id) }))
}

/**
 * Checks the employee's PIN: pin_missing without one, pin_invalid when wrong (details.remaining = tries left before the
 * lock). Every fifth wrong attempt in a row locks the PIN, longer each time: 15 minutes (pin_locked), 30 minutes
 * (pin_locked_long), then until the Leitung or the Träger unlocks it (pin_locked_permanent); while locked, the lock's
 * code is returned without looking at the PIN. details.lockedUntil is the end of a timed lock (null = lasting), and
 * details.newLock tells whether this try locked it (the tablet names the lock time then, later its end). A right PIN
 * resets the attempts and the lock level. Stamping and unlocking the child records count together. The caller has
 * checked that the person belongs to this tablet.
 */
export function verifyEmployeePin(db: Db, employeeId: number, pin: string, now: Date): void {
  const employee = db.select().from(employees).where(eq(employees.id, employeeId)).get()
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  if (employee.pinHash === null) throw new ServiceError(400, 'pin_missing')
  const lock = pinLockState(employee, now)
  if (lock.pinLockedPermanently || lock.pinLockedUntil !== null) {
    throw new ServiceError(423, pinLockCode(employee.pinLockLevel), { lockedUntil: lock.pinLockedUntil, newLock: false })
  }
  if (!verifyPassword(pin, employee.pinHash)) {
    const failed = employee.pinFailed + 1
    if (failed >= MAX_PIN_ATTEMPTS) {
      const level = Math.min(employee.pinLockLevel + 1, PIN_PERMANENT_LOCK_LEVEL)
      const minutes = PIN_LOCK_MINUTES[level - 1]
      const pinLockedUntil = minutes === undefined ? null : new Date(now.getTime() + minutes * 60_000).toISOString()
      db.update(employees).set({ pinFailed: 0, pinLockedUntil, pinLockLevel: level }).where(eq(employees.id, employeeId)).run()
      // The moment of the lock, whatever the PIN was used for (Zugriffsprotokoll).
      logPinLock(db, employeeId, now)
      throw new ServiceError(423, pinLockCode(level), { lockedUntil: pinLockedUntil, newLock: true })
    }
    db.update(employees).set({ pinFailed: failed }).where(eq(employees.id, employeeId)).run()
    throw new ServiceError(401, 'pin_invalid', { remaining: MAX_PIN_ATTEMPTS - failed })
  }
  if (employee.pinFailed !== 0 || employee.pinLockedUntil !== null || employee.pinLockLevel !== 0) {
    db.update(employees).set(PIN_RESET).where(eq(employees.id, employeeId)).run()
  }
  // A PIN hashed with other parameters than today's PIN cost (server/lib/password.ts) is hashed anew after its first
  // right use; the unlock and sign-in tokens stay (the PIN itself did not change).
  if (needsRehash(employee.pinHash, 'pin')) {
    db.update(employees).set({ pinHash: hashPin(pin) }).where(eq(employees.id, employeeId)).run()
  }
}

/**
 * The routes call this before a service checks a PIN (verifyEmployeePin): the scrypt work runs in the thread pool, the
 * service then takes its result (server/lib/password.ts prepareVerify). Nothing is counted or changed here. Only the
 * check, never the new hash of a PIN of another cost: this runs before the service's checks (lock, facility), and extra
 * time after a right PIN would tell a guess was right without counting it. The service makes that hash itself, after
 * its checks (with the PIN's low cost, and legacy PINs already have it).
 */
export async function preparePinCheck(db: Db, employeeId: number, pin: string): Promise<void> {
  const employee = db.select({ pinHash: employees.pinHash }).from(employees).where(eq(employees.id, employeeId)).get()
  if (!employee?.pinHash) return
  await prepareVerify(pin, employee.pinHash)
}

/** Before setting a PIN (setPin, changeOwnPin): its hash is made in the thread pool. */
export async function preparePinHash(pin: string): Promise<void> {
  if (isValidPin(pin)) await prepareHash(pin, 'pin')
}

/**
 * Checks the PIN (with the escalating lock of verifyEmployeePin) and stamps as "terminal". Only the facility's
 * employees, and helpers on the days they are planned here: anyone else is employee_not_found before the PIN is looked
 * at, so no attempt is counted. Employment is checked against the person's own record.
 */
export function terminalStamp(
  db: Db, facilityId: number, employeeId: number, pin: string, action: StampAction, now: Date = new Date(),
): TimeRecordDto {
  const { date } = nowInBerlin(now)
  const employee = db.select().from(employees).where(eq(employees.id, employeeId)).get()
  const isHome = employee?.facilityId === facilityId
  if (!employee || (!isHome && !helperIdsOn(db, facilityId, date).includes(employeeId))) {
    throw new ServiceError(404, 'employee_not_found')
  }
  const info = loadEmployee(db, employeeId)!.info
  if (!isEmployedOn(info, date)) throw new ServiceError(400, 'employee_not_employed')
  verifyEmployeePin(db, employeeId, pin, now)
  return stamp(db, employeeId, action, 'terminal', now)
}
