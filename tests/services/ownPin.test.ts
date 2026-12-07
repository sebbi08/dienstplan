import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { employees, signUnlocks, terminalUnlocks, users } from '../../server/db/schema'
import { verifyPassword } from '../../server/lib/password'
import { login, MAX_FAILED_LOGINS } from '../../server/services/auth'
import { changeOwnPin } from '../../server/services/ownPin'
import { setPin, verifyEmployeePin } from '../../server/services/terminal'
import { isTrivialPin } from '../../shared/domain/pin'
import { addEmployee, addFacility, addUser, createTestDb, errorCode, TEST_PASSWORD } from '../helpers/fixtures'

const NEW_PIN = '284719'

describe('trivial PINs (only for the own PIN)', () => {
  it('are six equal digits and runs up or down', () => {
    for (const pin of ['000000', '111111', '999999', '123456', '234567', '456789', '012345', '654321', '987654', '543210']) {
      expect(isTrivialPin(pin), pin).toBe(true)
    }
  })
  it('are not other PINs', () => {
    for (const pin of [NEW_PIN, '112233', '121212', '123457', '135790', '890123', '098765', '111112']) {
      expect(isTrivialPin(pin), pin).toBe(false)
    }
  })
})

describe('changing the own tablet PIN („Meine Tablet-PIN ändern“)', () => {
  let db: Db
  let anna: number
  const now = new Date('2026-12-07T09:00:00Z')
  const input = (pin = NEW_PIN, overrides: Partial<{ currentPassword: string; pinRepeat: string }> = {}) =>
    ({ currentPassword: TEST_PASSWORD, pin, pinRepeat: pin, ...overrides })
  const pinWorks = (employeeId: number, pin: string) => errorCode(() => verifyEmployeePin(db, employeeId, pin, now)) === null
  const employee = (id: number) => db.select().from(employees).where(eq(employees.id, id)).get()!
  const account = (id: number) => db.select().from(users).where(eq(users.id, id)).get()!

  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna')
  })

  it('sets the PIN for the own employee record (hashed) after the right password', () => {
    const user = addUser(db, 'anna', 'observer', anna)
    setPin(db, 1, anna, '135790')
    changeOwnPin(db, user, input(), now)
    const row = employee(anna)
    expect(row.pinHash).not.toContain(NEW_PIN)
    expect(verifyPassword(NEW_PIN, row.pinHash!)).toBe(true)
    expect(pinWorks(anna, '135790')).toBe(false)
    expect(pinWorks(anna, NEW_PIN)).toBe(true)
  })

  it('works for Gruppenleitung, Leitung and a Träger with an employee record, and gives a first PIN', () => {
    const roles = ['group_lead', 'admin', 'provider'] as const
    for (const role of roles) {
      const id = addEmployee(db, `Person ${role}`)
      changeOwnPin(db, addUser(db, role, role, id), input(), now)
      expect(pinWorks(id, NEW_PIN), role).toBe(true)
    }
  })

  it('sets the PIN in the home facility of the employee, also when the account looks at another facility', () => {
    const krippe = addFacility(db, 'Krippe')
    const kim = addEmployee(db, 'Kim', { facilityId: krippe })
    const provider = { ...addUser(db, 'kim', 'provider', kim), facilityId: 1 }
    changeOwnPin(db, provider, input(), now)
    expect(pinWorks(kim, NEW_PIN)).toBe(true)
  })

  it('refuses an account without an employee record', () => {
    const provider = addUser(db, 'traeger', 'provider')
    expect(errorCode(() => changeOwnPin(db, provider, input(), now))).toBe('no_employee')
  })

  it('refuses a wrong password, counts it like a failed login and refuses everything while the account is locked', () => {
    const user = addUser(db, 'anna', 'observer', anna)
    setPin(db, 1, anna, '135790')
    for (let attempt = 1; attempt < MAX_FAILED_LOGINS; attempt++) {
      expect(errorCode(() => changeOwnPin(db, user, input(NEW_PIN, { currentPassword: 'wrong' }), now))).toBe('wrong_password')
      expect(account(user.id).failedLogins).toBe(attempt)
    }
    expect(errorCode(() => changeOwnPin(db, user, input(NEW_PIN, { currentPassword: 'wrong' }), now))).toBe('login_locked')
    // Locked: not even the right password helps, and the sign-in is locked as well (same protection).
    expect(errorCode(() => changeOwnPin(db, user, input(), new Date('2026-12-07T09:14:00Z')))).toBe('login_locked')
    expect(login(db, 'anna', TEST_PASSWORD, new Date('2026-12-07T09:14:00Z'))).toEqual({ ok: false, reason: 'locked' })
    expect(pinWorks(anna, '135790')).toBe(true)
    // After the lock the right password works again and starts the count anew.
    changeOwnPin(db, user, input(), new Date('2026-12-07T09:16:00Z'))
    expect(pinWorks(anna, NEW_PIN)).toBe(true)
    expect(account(user.id).failedLogins).toBe(0)
  })

  it('counts wrong passwords of the PIN form and of the sign-in together', () => {
    const user = addUser(db, 'anna', 'observer', anna)
    for (let attempt = 1; attempt < MAX_FAILED_LOGINS; attempt++) expect(login(db, 'anna', 'wrong', now).ok).toBe(false)
    expect(errorCode(() => changeOwnPin(db, user, input(NEW_PIN, { currentPassword: 'wrong' }), now))).toBe('login_locked')
  })

  it('checks the password before the PIN, so a wrong password counts even with a bad PIN', () => {
    const user = addUser(db, 'anna', 'observer', anna)
    expect(errorCode(() => changeOwnPin(db, user, input('12345', { currentPassword: 'wrong' }), now))).toBe('wrong_password')
    expect(account(user.id).failedLogins).toBe(1)
  })

  it('refuses PINs that are not exactly six digits, trivial PINs and two different entries', () => {
    const user = addUser(db, 'anna', 'observer', anna)
    for (const pin of ['12345', '1234567', '12a456', '', ' 28471', '２８４７１９']) {
      expect(errorCode(() => changeOwnPin(db, user, input(pin), now)), pin).toBe('pin_format')
    }
    for (const pin of ['111111', '123456', '654321']) {
      expect(errorCode(() => changeOwnPin(db, user, input(pin), now)), pin).toBe('pin_trivial')
    }
    expect(errorCode(() => changeOwnPin(db, user, input(NEW_PIN, { pinRepeat: '284710' }), now))).toBe('pin_mismatch')
    expect(employee(anna).pinHash).toBeNull()
  })

  it('never tells that another person already uses the PIN', () => {
    const berta = addEmployee(db, 'Berta')
    setPin(db, 1, berta, NEW_PIN)
    changeOwnPin(db, addUser(db, 'anna', 'observer', anna), input(), now)
    expect(pinWorks(anna, NEW_PIN)).toBe(true)
    expect(pinWorks(berta, NEW_PIN)).toBe(true)
  })

  it('ends the own running tablet unlocks and the PIN lock, but no one else’s', () => {
    const user = addUser(db, 'anna', 'observer', anna)
    const berta = addEmployee(db, 'Berta')
    const tablet = addUser(db, 'tablet', 'terminal')
    const tablet2 = addUser(db, 'tablet2', 'terminal')
    const at = now.toISOString()
    db.insert(terminalUnlocks).values({ id: 'a', terminalUserId: tablet.id, facilityId: 1, employeeId: anna, createdAt: at, lastActiveAt: at }).run()
    db.insert(terminalUnlocks).values({ id: 'b', terminalUserId: tablet2.id, facilityId: 1, employeeId: berta, createdAt: at, lastActiveAt: at }).run()
    db.insert(signUnlocks).values({ id: 's', terminalUserId: tablet2.id, facilityId: 1, employeeId: anna, createdAt: at, lastActiveAt: at }).run()
    db.update(employees).set({ pinFailed: 2, pinLockLevel: 3, pinLockedUntil: at }).where(eq(employees.id, anna)).run()
    changeOwnPin(db, user, input(), now)
    expect(db.select().from(terminalUnlocks).all().map(row => row.employeeId)).toEqual([berta])
    expect(db.select().from(signUnlocks).all()).toEqual([])
    expect(employee(anna)).toMatchObject({ pinFailed: 0, pinLockLevel: 0, pinLockedUntil: null })
  })

  it('leaves the office path as it is: the Leitung still sets any six digits, also 111111', () => {
    setPin(db, 1, anna, '111111')
    expect(pinWorks(anna, '111111')).toBe(true)
  })
})
