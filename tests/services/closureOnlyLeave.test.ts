import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  employeeHours, employees, entries, facilities, leaveEntitlements, longAbsences, parentalLeaves, weekTemplateEntries,
} from '../../server/db/schema'
import { previewClosuresForEmployee, previewClosuresForNew } from '../../server/services/closurePreview'
import { createClosure, updateClosure } from '../../server/services/closures'
import {
  createEmployee, getEmployee, moveEmployeeToFacility, setClosureOnlyContract, setClosureOnlyLeave, setEntitlement,
} from '../../server/services/employees'
import { applyToCells } from '../../server/services/entries'
import { getLeaveAccount } from '../../server/services/leave'
import { enterLeave } from '../../server/services/leaveEntries'
import { addLeaveExtraDays } from '../../server/services/leaveExtraDays'
import { getLeaveForfeitList, getMyLeaveForfeitNotice } from '../../server/services/leaveForfeit'
import { createLeaveRequest, decideLeaveRequest, previewLeaveRequest, setLeaveModule } from '../../server/services/leaveRequests'
import { loadEntries } from '../../server/services/queries'
import { releaseMonth } from '../../server/services/release'
import { revertToRelease } from '../../server/services/revert'
import { applyWeekTemplate, createWeekTemplate } from '../../server/services/weekTemplates'
import { ServiceError } from '../../server/lib/errors'
import { cellKey } from '../../shared/domain/cells'
import type { ClosureOnlyLeave } from '../../shared/domain/closureOnlyLeave'
import { PERMISSION_KEYS } from '../../shared/domain/permissions'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addHelpOut, addUser, codeId, createTestDb, errorCode, makePlanner, templateId } from '../helpers/fixtures'

// Facility 1 lies in Baden-Württemberg. The TVöD switch is turned off for the statutory cases (with it on the TVöD
// entitlement is the contractual one, see „the contractual entitlement“). 2026-08-03 and 2026-11-02 are Mondays without
// public holidays around them; so is 2027-08-02.
const summer = { startDate: '2026-08-03', endDate: '2026-08-21', label: 'Sommer', mode: 'vacation' as const }
const autumn = { startDate: '2026-10-26', endDate: '2026-11-06', label: 'Herbst', mode: 'vacation' as const }
const summer2027 = { startDate: '2027-08-02', endDate: '2027-08-20', label: 'Sommer', mode: 'vacation' as const }
const today = '2026-10-07'

/** The counted entitlement of a year with closures entered and no contractual entitlement. */
function counted(closureDays: number, statutoryMinimum: number, shortfall: number, more: Partial<ClosureOnlyLeave> = {}): ClosureOnlyLeave {
  return { closureDays, closuresEntered: true, statutoryMinimum, contractDays: null, contractSource: null, shortfall, ...more }
}

function closureOnlyPerson(db: Db, leitung: SessionUser, input: { name: string; validFrom?: string; workdays?: number; facilityId?: number }): number {
  return createEmployee(db, leitung, input.facilityId ?? 1, {
    name: input.name, shortName: '', weeklyMinutes: 2340, validFrom: input.validFrom ?? '2026-01-01', workdays: input.workdays,
    closureOnlyLeave: true,
  })
}

describe('„Urlaub nur an Schließtagen“', () => {
  let db: Db
  let leitung: SessionUser
  beforeEach(() => {
    db = createTestDb()
    leitung = addUser(db, 'leitung', 'admin')
    db.update(facilities).set({ tvoedSue: false }).where(eq(facilities.id, 1)).run()
  })
  const accountOf = (employeeId: number, year = 2026) => getLeaveAccount(db, employeeId, year, today)
  const write = (employeeId: number, from: string, to: string, key: string) =>
    applyToCells(db, leitung, 1, datesBetween(from, to).map(date => ({ employeeId, date })), 'replace', { kind: 'code', codeId: codeId(db, key) })
  const vacation = (employeeId: number, from: string, to: string) => write(employeeId, from, to, 'vacation')

  describe('the counted entitlement', () => {
    it('is the closure days of a 5-day week, topped up to the statutory minimum', () => {
      createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      const account = accountOf(anna)
      expect(account.closureOnly).toEqual(counted(15, 20, 5))
      expect(account.account).toMatchObject({ entitlement: 20, carriedOver: 0, taken: 15, planned: 0, available: 5 })
      expect(account.hasEntitlement).toBe(true)
      // The closure days are booked as Urlaub exactly as for everyone.
      expect(loadEntries(db, { employeeId: anna, codeKey: 'vacation' })).toHaveLength(15)
    })

    it('counts only the working days of a part-time pattern (Monday to Wednesday)', () => {
      createClosure(db, leitung, 1, summer)
      const berta = closureOnlyPerson(db, leitung, { name: 'Berta', workdays: 0b0000111 })
      // 3 weeks × 3 days; minimum 24 × 3 / 6 = 12.
      expect(accountOf(berta).closureOnly).toEqual(counted(9, 12, 3))
      expect(accountOf(berta).account.entitlement).toBe(12)
    })

    it('needs no top-up when the closures give at least the minimum', () => {
      createClosure(db, leitung, 1, summer)
      createClosure(db, leitung, 1, { ...autumn, startDate: '2026-10-26' })
      const clara = closureOnlyPerson(db, leitung, { name: 'Clara' })
      expect(accountOf(clara).closureOnly).toEqual(counted(25, 20, 0))
      expect(accountOf(clara).account).toMatchObject({ entitlement: 25, available: 0 })
    })

    it('counts only closures within the employment and the pro-rata minimum of a mid-year entry', () => {
      createClosure(db, leitung, 1, { startDate: '2026-04-07', endDate: '2026-04-10', label: 'Ostern', mode: 'vacation' })
      createClosure(db, leitung, 1, { startDate: '2026-11-02', endDate: '2026-11-06', label: 'Herbst', mode: 'vacation' })
      const dora = closureOnlyPerson(db, leitung, { name: 'Dora', validFrom: '2026-08-01' })
      // Joining after 1 July: 5 full months, 20 × 5 / 12 = 8,33 (§ 5 BUrlG); the Easter closure lies before the entry.
      expect(accountOf(dora).closureOnly).toEqual(counted(5, 8.33, 3.33))
      expect(accountOf(dora).account.entitlement).toBe(8.33)
      // Not employed in 2025: no account.
      expect(accountOf(dora, 2025).closureOnly).toBeNull()
      expect(accountOf(dora, 2025).hasEntitlement).toBe(false)
    })

    it('counts the pro-rata minimum of a year of leaving', () => {
      createClosure(db, leitung, 1, { startDate: '2026-04-07', endDate: '2026-04-10', label: 'Ostern', mode: 'vacation' })
      const emil = closureOnlyPerson(db, leitung, { name: 'Emil' })
      db.update(employees).set({ leftOn: '2026-05-31' }).where(eq(employees.id, emil)).run()
      // Leaving in the first half of the year: 5 full months (§ 5 (1) c BUrlG).
      expect(accountOf(emil).closureOnly).toEqual(counted(4, 8.33, 4.33))
    })

    it('leaves out public holidays inside a closure', () => {
      // Pfingstmontag (25 May) and Fronleichnam (4 June) are public holidays in Baden-Württemberg.
      createClosure(db, leitung, 1, { startDate: '2026-05-25', endDate: '2026-06-05', label: 'Pfingsten', mode: 'vacation' })
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      expect(accountOf(anna).closureOnly).toEqual(counted(8, 20, 12))
    })

    it('follows a changed closure right away', () => {
      const closure = createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      updateClosure(db, leitung, 1, closure.id, { ...summer, endDate: '2026-08-14' })
      expect(accountOf(anna).closureOnly).toEqual(counted(10, 20, 10))
      updateClosure(db, leitung, 1, closure.id, { ...summer, endDate: '2026-09-04' })
      expect(accountOf(anna).closureOnly).toEqual(counted(25, 20, 0))
      expect(accountOf(anna).account).toMatchObject({ entitlement: 25, taken: 25, available: 0 })
      // Closure-day mode takes no leave: nothing counted, and no closure as leave is entered any more (no top-up).
      updateClosure(db, leitung, 1, closure.id, { ...summer, mode: 'closure_day' })
      expect(accountOf(anna).closureOnly).toEqual(counted(0, 20, 0, { closuresEntered: false }))
    })

    it('leaves out the days of Langzeitkrank: no leave is used there, the top-up grows', () => {
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      db.insert(longAbsences).values({
        employeeId: anna, reason: 'sick', start: '2026-08-10', end: '2026-08-14', createdAt: 'now', updatedAt: 'now',
      }).run()
      createClosure(db, leitung, 1, summer)
      const account = accountOf(anna)
      expect(account.closureOnly).toEqual(counted(10, 20, 10))
      // The closure booked only the 10 other days; the account counts them against the 20.
      expect(account.account).toMatchObject({ entitlement: 20, taken: 10, available: 10 })
    })

    it('lowers the minimum by an unpaid long absence („Sonstiges“)', () => {
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      db.insert(longAbsences).values({
        employeeId: anna, reason: 'other', start: '2026-01-01', end: '2026-03-31', createdAt: 'now', updatedAt: 'now',
      }).run()
      createClosure(db, leitung, 1, summer)
      // 3 of 12 months unpaid: 20 × 9 / 12 = 15 (no leave accrues during unpaid special leave).
      expect(accountOf(anna).closureOnly).toEqual(counted(15, 15, 0))
    })

    it('lowers the minimum by a declared Elternzeit cut', () => {
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      db.insert(parentalLeaves).values({
        employeeId: anna, childBirthDate: '2025-12-20', start: '2026-01-01', end: '2026-06-30', reduceLeave: true,
        createdAt: 'now', updatedAt: 'now',
      }).run()
      createClosure(db, leitung, 1, summer)
      // 6 full months of a full Elternzeit with the cut declared: 20 × 6 / 12 = 10 (§ 17 Abs. 1 BEEG).
      expect(accountOf(anna).closureOnly).toEqual(counted(15, 10, 0))
    })

    it('counts every weekly-hours entry of the year for the minimum: 3 → 5 days a week on 1 July', () => {
      const berta = closureOnlyPerson(db, leitung, { name: 'Berta', workdays: 0b0000111 })
      db.insert(employeeHours).values({ employeeId: berta, weeklyMinutes: 2340, validFrom: '2026-07-01', workdays: 0b0011111 }).run()
      createClosure(db, leitung, 1, summer)
      // 12 × 6/12 + 20 × 6/12 = 16 (not the 12 of the pattern on 1 January): one day to top up.
      expect(accountOf(berta).closureOnly).toEqual(counted(15, 16, 1))
    })

    it('counts every weekly-hours entry of the year for the minimum: 5 → 3 days a week on 1 July', () => {
      const berta = closureOnlyPerson(db, leitung, { name: 'Berta' })
      db.insert(employeeHours).values({ employeeId: berta, weeklyMinutes: 1404, validFrom: '2026-07-01', workdays: 0b0000111 }).run()
      createClosure(db, leitung, 1, summer)
      // 20 × 6/12 + 12 × 6/12 = 16 (not the 20 of the pattern on 1 January); the closure takes 9 days of Monday–Wednesday.
      expect(accountOf(berta).closureOnly).toEqual(counted(9, 16, 7))
    })

    it('reads the former facility\'s closures the home way before a move-in', () => {
      const provider = addUser(db, 'traeger', 'provider')
      const krippe = addFacility(db, 'Krippe')
      db.update(facilities).set({ tvoedSue: false }).where(eq(facilities.id, krippe)).run()
      createClosure(db, leitung, 1, summer)
      const ben = closureOnlyPerson(db, leitung, { name: 'Ben' })
      moveEmployeeToFacility(db, provider, ben, krippe, new Date('2026-08-12T10:00:00Z'))
      createClosure(db, provider, krippe, { startDate: '2026-11-02', endDate: '2026-11-06', label: 'Herbst', mode: 'vacation' })
      // 3.–11. August in the old facility (7 days) and the 5 autumn days in the new one.
      expect(accountOf(ben).closureOnly).toEqual(counted(12, 20, 8))
      // A day of the old closure changed by hand since still counts, as it would at home.
      db.delete(entries).where(and(eq(entries.employeeId, ben), eq(entries.date, '2026-08-10'))).run()
      expect(accountOf(ben).closureOnly).toEqual(counted(12, 20, 8))
    })
  })

  describe('the contractual entitlement', () => {
    it('tops up to the TVöD entitlement while the facility works under the TVöD', () => {
      db.update(facilities).set({ tvoedSue: true }).where(eq(facilities.id, 1)).run()
      createClosure(db, leitung, 1, summer)
      createClosure(db, leitung, 1, autumn)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      expect(accountOf(anna).closureOnly).toEqual(counted(25, 20, 5, { contractDays: 30, contractSource: 'tvoed' }))
      expect(accountOf(anna).account).toMatchObject({ entitlement: 30, available: 5 })
      vacation(anna, '2026-11-09', '2026-11-13')
      expect(errorCode(() => vacation(anna, '2026-11-16', '2026-11-16'))).toBe('closure_only_leave')
      // 31 days from 2027 on.
      expect(accountOf(anna, 2027).closureOnly?.contractDays).toBe(31)
    })

    it('tops up to the entitlement recorded before switching it on', () => {
      createClosure(db, leitung, 1, summer)
      const berta = addEmployee(db, 'Berta')
      setEntitlement(db, 1, berta, 2026, { days: 28, carriedOverDays: 0 }, leitung)
      setClosureOnlyLeave(db, 1, berta, true, 2026, leitung)
      expect(accountOf(berta).closureOnly).toEqual(counted(15, 20, 13, { contractDays: 28, contractSource: 'recorded' }))
      expect(accountOf(berta).account.entitlement).toBe(28)
    })
  })

  describe('switching it on and off', () => {
    it('reads recorded entitlements only as the contract and refuses to record one for such a year', () => {
      createClosure(db, leitung, 1, summer)
      const anna = addEmployee(db, 'Anna')
      setEntitlement(db, 1, anna, 2026, { days: 30, carriedOverDays: 4 }, leitung)
      expect(setClosureOnlyLeave(db, 1, anna, true, 2026, leitung)).toEqual({ closureOnlyFromYear: 2026, closureOnlyUntilYear: null })
      // The first year keeps the carry-over entered for it; the recorded 30 days are the contract.
      expect(accountOf(anna).account).toMatchObject({ entitlement: 30, carriedOver: 4 })
      expect(errorCode(() => setEntitlement(db, 1, anna, 2026, { days: 28, carriedOverDays: 0 }, leitung))).toBe('closure_only_entitlement')
      expect(getEmployee(db, 1, anna, today, new Set(PERMISSION_KEYS))).toMatchObject({ closureOnlyFromYear: 2026, closureOnlyUntilYear: null })
      // Off from its first year: gone altogether.
      expect(setClosureOnlyLeave(db, 1, anna, false, 2026, leitung)).toEqual({ closureOnlyFromYear: null, closureOnlyUntilYear: null })
      expect(accountOf(anna).account).toMatchObject({ entitlement: 30, carriedOver: 4 })
      expect(accountOf(anna).closureOnly).toBeNull()
    })

    it('switched off from 2027 leaves 2026 as it was, without a phantom carry-over (the new contract applies from 2027)', () => {
      const dora = addEmployee(db, 'Dora')
      setEntitlement(db, 1, dora, 2026, { days: 20, carriedOverDays: 0 }, leitung)
      setClosureOnlyLeave(db, 1, dora, true, 2026, leitung)
      createClosure(db, leitung, 1, summer)
      vacation(dora, '2026-11-02', '2026-11-06')
      const before = accountOf(dora)
      expect(before.account).toMatchObject({ entitlement: 20, carriedOver: 0, available: 0 })
      expect(setClosureOnlyLeave(db, 1, dora, false, 2027, leitung)).toEqual({ closureOnlyFromYear: 2026, closureOnlyUntilYear: 2026 })
      expect(accountOf(dora)).toEqual(before)
      // 2027: the recorded entitlement again, nothing carried over (all of 2026 was taken).
      expect(accountOf(dora, 2027).closureOnly).toBeNull()
      expect(accountOf(dora, 2027).account).toMatchObject({ entitlement: 20, carriedOver: 0, available: 20 })
      setEntitlement(db, 1, dora, 2027, { days: 30, carriedOverDays: 0 }, leitung)
      expect(accountOf(dora, 2027).account).toMatchObject({ entitlement: 30, carriedOver: 0, available: 30 })
      expect(errorCode(() => setEntitlement(db, 1, dora, 2026, { days: 30, carriedOverDays: 0 }, leitung))).toBe('closure_only_entitlement')
    })

    it('switched on from 2027 never touches 2026; what is left of 2026 carries over', () => {
      const emil = addEmployee(db, 'Emil')
      setEntitlement(db, 1, emil, 2026, { days: 30, carriedOverDays: 2 }, leitung)
      vacation(emil, '2026-11-02', '2026-11-06')
      const before = accountOf(emil)
      setClosureOnlyLeave(db, 1, emil, true, 2027, leitung)
      expect(accountOf(emil)).toEqual(before)
      createClosure(db, leitung, 1, summer2027)
      const next = accountOf(emil, 2027)
      // 2027: 15 closure days, the recorded 30 as the contract, 27 carried over from 2026.
      expect(next.closureOnly).toEqual(counted(15, 20, 15, { contractDays: 30, contractSource: 'recorded' }))
      expect(next.account).toMatchObject({ entitlement: 30, carriedOver: 27 })
      expect(next.carriedAutomatically).toBe(true)
    })

    it('switches on again only right after its last year', () => {
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      setClosureOnlyLeave(db, 1, anna, false, 2027, leitung)
      const gap = catchError(() => setClosureOnlyLeave(db, 1, anna, true, 2028, leitung))
      expect(gap?.code).toBe('closure_only_gap')
      expect(gap?.details).toEqual({ year: 2026 })
      expect(setClosureOnlyLeave(db, 1, anna, true, 2027, leitung)).toEqual({ closureOnlyFromYear: 2026, closureOnlyUntilYear: null })
    })

    it('is switched by who may save the entitlement, never on the own record by a Mitarbeiter', () => {
      const anna = addEmployee(db, 'Anna')
      const own = addUser(db, 'anna', 'observer', anna)
      expect(errorCode(() => setClosureOnlyLeave(db, 1, anna, true, 2026, own))).toBe('own_account')
      expect(errorCode(() => setClosureOnlyLeave(db, 1, 999, true, 2026, leitung))).toBe('employee_not_found')
    })

    it('starts with the year of „gültig ab“ when set on creating, and records no entitlement then', () => {
      const anna = createEmployee(db, leitung, 1, {
        name: 'Anna', shortName: '', weeklyMinutes: 2340, validFrom: '2027-02-01', closureOnlyLeave: true, vacationDays: 30, carriedOverDays: 3,
      })
      expect(getEmployee(db, 1, anna, today, new Set(PERMISSION_KEYS))).toMatchObject({ closureOnlyFromYear: 2027, closureOnlyUntilYear: null })
      expect(db.select().from(leaveEntitlements).where(eq(leaveEntitlements.employeeId, anna)).all()).toEqual([])
    })

    it('takes the „Vertraglicher Urlaubsanspruch“ when creating, „nach TVöD“ by default, and shows it in the preview', () => {
      db.update(facilities).set({ tvoedSue: true }).where(eq(facilities.id, 1)).run()
      createClosure(db, leitung, 1, summer)
      const base = { shortName: '', weeklyMinutes: 2340, validFrom: '2026-01-01', closureOnlyLeave: true }
      const anna = createEmployee(db, leitung, 1, { ...base, name: 'Anna', closureOnlyContract: 'own', closureOnlyContractDays: 26 })
      expect(getEmployee(db, 1, anna, today, new Set(PERMISSION_KEYS))).toMatchObject({ closureOnlyContract: 'own', closureOnlyContractDays: 26 })
      expect(accountOf(anna).closureOnly).toMatchObject({ contractDays: 26, contractSource: 'own', shortfall: 11 })
      const berta = createEmployee(db, leitung, 1, { ...base, name: 'Berta' })
      expect(getEmployee(db, 1, berta, today, new Set(PERMISSION_KEYS))).toMatchObject({ closureOnlyContract: 'tvoed', closureOnlyContractDays: null })
      const clara = createEmployee(db, leitung, 1, { ...base, name: 'Clara', closureOnlyContract: 'statutory', closureOnlyContractDays: 30 })
      expect(getEmployee(db, 1, clara, today, new Set(PERMISSION_KEYS))).toMatchObject({ closureOnlyContract: 'statutory', closureOnlyContractDays: null })
      // Without „Urlaub nur an Schließtagen“ the choice is not stored.
      const dora = createEmployee(db, leitung, 1, { ...base, name: 'Dora', closureOnlyLeave: false, closureOnlyContract: 'statutory' })
      expect(getEmployee(db, 1, dora, today, new Set(PERMISSION_KEYS))).toMatchObject({ closureOnlyContract: 'tvoed' })
      expect(errorCode(() => createEmployee(db, leitung, 1, { ...base, name: 'Emil', closureOnlyContract: 'own', closureOnlyContractDays: 70 })))
        .toBe('closure_only_contract_days')
      const preview = (more: object) => previewClosuresForNew(db, 1, { validFrom: '2026-01-01', workdays: 31, closureOnlyLeave: true, ...more })[0]!.closureOnly
      expect(preview({})).toMatchObject({ contractDays: 30, contractSource: 'tvoed', shortfall: 15 })
      expect(preview({ closureOnlyContract: 'own', closureOnlyContractDays: 26 })).toMatchObject({ contractDays: 26, contractSource: 'own', shortfall: 11 })
      expect(preview({ closureOnlyContract: 'statutory' })).toMatchObject({ contractDays: null, shortfall: 5 })
    })

    it('shows the counted entitlement in the create form\'s preview', () => {
      createClosure(db, leitung, 1, summer)
      const [first, second] = previewClosuresForNew(db, 1, { validFrom: '2026-01-01', workdays: 31, closureOnlyLeave: true, vacationDays: 30 })
      expect(first!.closureOnly).toEqual(counted(15, 20, 5))
      expect(first!.entitlementDays).toBe(20)
      // No 2027 closures yet: nothing topped up.
      expect(second!.closureOnly).toMatchObject({ closuresEntered: false, shortfall: 0 })
    })
  })

  describe('leave outside closures', () => {
    it('is refused in the plan beyond the top-up; Sonderurlaub and Überstundenfrei stay possible', () => {
      createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      // The 5 days up to the minimum fit …
      vacation(anna, '2026-11-02', '2026-11-06')
      expect(accountOf(anna).account.available).toBe(0)
      // … one more does not, and nothing is written.
      const refusal = catchError(() => vacation(anna, '2026-11-09', '2026-11-09'))
      expect(refusal?.code).toBe('closure_only_leave')
      expect(refusal?.details).toEqual({ name: 'Anna', year: 2026, left: 0 })
      expect(loadEntries(db, { employeeId: anna, from: '2026-11-09', to: '2026-11-09' })).toEqual([])
      for (const key of ['special_leave', 'overtime_off']) {
        applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2026-11-10' }], 'replace', { kind: 'code', codeId: codeId(db, key) })
        expect(loadEntries(db, { employeeId: anna, from: '2026-11-10', to: '2026-11-10' })[0]!.codeKey).toBe(key)
      }
    })

    it('refuses a range over the top-up as a whole, also through „Urlaub eintragen“', () => {
      createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      const refusal = catchError(() => enterLeave(db, leitung, 1, anna, { from: '2026-11-02', to: '2026-11-09', kind: 'vacation', overwrite: false }))
      expect(refusal?.details).toEqual({ name: 'Anna', year: 2026, left: 5 })
      expect(loadEntries(db, { employeeId: anna, from: '2026-11-01', to: '2026-11-30' })).toEqual([])
      expect(enterLeave(db, leitung, 1, anna, { from: '2026-11-02', to: '2026-11-06', kind: 'vacation', overwrite: false }).booked).toBe(5)
    })

    it('allows the extra days on top (Zusatztag), also without a recorded entitlement', () => {
      createClosure(db, leitung, 1, summer)
      createClosure(db, leitung, 1, autumn)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      expect(accountOf(anna).account.available).toBe(0)
      expect(errorCode(() => vacation(anna, '2026-11-09', '2026-11-09'))).toBe('closure_only_leave')
      addLeaveExtraDays(db, leitung, 1, anna, { year: 2026, days: 1, reason: 'Dank für Sommerfest' })
      vacation(anna, '2026-11-09', '2026-11-09')
      expect(accountOf(anna).account).toMatchObject({ entitlement: 25, extraDays: 1, available: 0 })
    })

    it('makes a closure day spent sick plannable outside', () => {
      createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      write(anna, '2026-08-03', '2026-08-03', 'sick')
      expect(accountOf(anna).account.available).toBe(6)
      vacation(anna, '2026-11-02', '2026-11-09')
      expect(errorCode(() => vacation(anna, '2026-11-10', '2026-11-10'))).toBe('closure_only_leave')
    })

    it('leaves everyone else as before (the account may go below zero)', () => {
      const berta = addEmployee(db, 'Berta')
      setEntitlement(db, 1, berta, 2026, { days: 2, carriedOverDays: 0 }, leitung)
      vacation(berta, '2026-11-02', '2026-11-06')
      expect(accountOf(berta).account.available).toBe(-3)
    })

    it('still edits a year already in the minus after a closure grew, without adding leave', () => {
      const closure = createClosure(db, leitung, 1, { ...summer, endDate: '2026-08-07' })
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      // 5 closure days + 15 up to the minimum: 15 taken outside.
      vacation(anna, '2026-11-02', '2026-11-20')
      updateClosure(db, leitung, 1, closure.id, summer)
      expect(accountOf(anna).account.available).toBe(-10)
      // Writing Urlaub again on a day that already holds it adds nothing: allowed.
      vacation(anna, '2026-11-02', '2026-11-02')
      expect(errorCode(() => vacation(anna, '2026-11-23', '2026-11-23'))).toBe('closure_only_leave')
    })

    it('is checked again when a released month is reset', () => {
      createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      vacation(anna, '2026-11-02', '2026-11-06')
      releaseMonth(db, leitung, 1, 2026, 11, new Date('2026-10-20T10:00:00Z'))
      // The 5 days are moved to December …
      applyToCells(db, leitung, 1, datesBetween('2026-11-02', '2026-11-06').map(date => ({ employeeId: anna, date })), 'clear', null)
      vacation(anna, '2026-12-07', '2026-12-11')
      // … so resetting November would bring 5 days too many back: refused, nothing reset.
      const keys = datesBetween('2026-11-02', '2026-11-06').map(date => cellKey(anna, date))
      expect(errorCode(() => revertToRelease(db, leitung, 1, 2026, 11, keys))).toBe('closure_only_leave')
      expect(loadEntries(db, { employeeId: anna, from: '2026-11-01', to: '2026-11-30' })).toEqual([])
      // Without the December days the reset goes through.
      applyToCells(db, leitung, 1, datesBetween('2026-12-07', '2026-12-11').map(date => ({ employeeId: anna, date })), 'clear', null)
      expect(revertToRelease(db, leitung, 1, 2026, 11, keys)).toBe(5)
    })

    describe('requests', () => {
      let anna: number
      let annaUser: SessionUser
      beforeEach(() => {
        setLeaveModule(db, { enabled: true, plannerIds: [] })
        createClosure(db, leitung, 1, summer)
        anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
        annaUser = addUser(db, 'anna', 'observer', anna)
      })
      const request = (from: string, to: string) => createLeaveRequest(db, annaUser, { from, to, note: '' }, today)

      it('are refused beyond the top-up, counting the other open requests', () => {
        expect(previewLeaveRequest(db, annaUser, '2026-11-02', '2026-11-04', today).availableAfter).toBe(2)
        request('2026-11-02', '2026-11-04')
        const refusal = catchError(() => request('2026-11-09', '2026-11-11'))
        expect(refusal?.code).toBe('closure_only_leave')
        expect(refusal?.details).toEqual({ name: 'Anna', year: 2026, left: 2 })
        expect(errorCode(() => previewLeaveRequest(db, annaUser, '2026-11-09', '2026-11-11', today))).toBe('closure_only_leave')
        expect(request('2026-11-09', '2026-11-10')).toBeGreaterThan(0)
      })

      it('leave Überstundenfrei requests alone', () => {
        vacation(anna, '2026-11-02', '2026-11-06')
        expect(createLeaveRequest(db, annaUser, { from: '2026-11-16', to: '2026-11-20', note: '', kind: 'overtime_off' }, today)).toBeGreaterThan(0)
      })

      it('cannot be approved over the top-up either (the plan refuses)', () => {
        const id = request('2026-11-02', '2026-11-06')
        // Meanwhile the top-up was used in the plan.
        vacation(anna, '2026-11-16', '2026-11-20')
        makePlanner(db, leitung)
        expect(errorCode(() => decideLeaveRequest(db, leitung, 1, id, { approve: true, note: '', overwrite: false }))).toBe('closure_only_leave')
        expect(loadEntries(db, { employeeId: anna, from: '2026-11-02', to: '2026-11-06' })).toEqual([])
      })

      it('get no top-up for a year without closures yet: no minus once they are entered (the −14 case)', () => {
        // The 5 days up to the 2026 minimum are taken, so nothing carries into 2027.
        vacation(anna, '2026-11-02', '2026-11-06')
        expect(accountOf(anna, 2027).closureOnly).toEqual(counted(0, 20, 0, { closuresEntered: false }))
        expect(accountOf(anna, 2027).account).toMatchObject({ entitlement: 0, available: 0 })
        const refusal = catchError(() => request('2027-05-03', '2027-05-28'))
        expect(refusal?.code).toBe('closure_only_leave')
        expect(refusal?.details).toEqual({ name: 'Anna', year: 2027, left: 0 })
        expect(errorCode(() => vacation(anna, '2027-03-01', '2027-03-26'))).toBe('closure_only_leave')
        // A Zusatztag can be taken outside meanwhile.
        addLeaveExtraDays(db, leitung, 1, anna, { year: 2027, days: 1, reason: 'Dank' })
        vacation(anna, '2027-03-01', '2027-03-01')
        // Once the 2027 closures are entered the top-up is there, and the account never went below 0.
        createClosure(db, leitung, 1, summer2027)
        expect(accountOf(anna, 2027).closureOnly).toEqual(counted(15, 20, 5))
        expect(accountOf(anna, 2027).account).toMatchObject({ entitlement: 20, extraDays: 1, planned: 16, available: 5 })
      })
    })
  })

  describe('a closure over the turn of the year (23.12.2026–08.01.2027)', () => {
    const christmas = { startDate: '2026-12-23', endDate: '2027-01-08', label: 'Weihnachten', mode: 'vacation' as const }

    it('counts as entered only for the year it starts in: no top-up for 2027 until a 2027 closure is entered', () => {
      setLeaveModule(db, { enabled: true, plannerIds: [] })
      createClosure(db, leitung, 1, summer)
      createClosure(db, leitung, 1, autumn)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      const annaUser = addUser(db, 'anna', 'observer', anna)
      // 2026: 25 closure days, all taken – nothing is carried into 2027.
      expect(accountOf(anna, 2027).closureOnly).toEqual(counted(0, 20, 0, { closuresEntered: false }))
      createClosure(db, leitung, 1, christmas)
      expect(accountOf(anna).closureOnly?.closuresEntered).toBe(true)
      expect(accountOf(anna).account.available).toBe(0)
      // 2027: 4., 5., 7. and 8. January (6 January is a public holiday in Baden-Württemberg) are counted and booked, but the
      // year is not entered yet: no top-up, the neutral notice stays.
      const next = accountOf(anna, 2027)
      expect(next.closureOnly).toEqual(counted(4, 20, 0, { closuresEntered: false }))
      expect(next.account).toMatchObject({ entitlement: 4, carriedOver: 0, available: 0 })
      // Leave in March 2027 is refused (the reviewer's probe: 15 days 01.–19.03.2027), in the plan and as a request.
      expect(errorCode(() => vacation(anna, '2027-03-01', '2027-03-19'))).toBe('closure_only_leave')
      expect(loadEntries(db, { employeeId: anna, from: '2027-03-01', to: '2027-03-31' })).toEqual([])
      expect(errorCode(() => createLeaveRequest(db, annaUser, { from: '2027-03-01', to: '2027-03-19', note: '' }, today))).toBe('closure_only_leave')
      // The previews say the same: 2027 not entered.
      expect(previewClosuresForEmployee(db, 1, anna, today)[1]!.closureOnly).toMatchObject({ closuresEntered: false, shortfall: 0 })
      expect(previewClosuresForNew(db, 1, { validFrom: '2026-01-01', workdays: 31, closureOnlyLeave: true })[1]!.closureOnly)
        .toMatchObject({ closuresEntered: false, shortfall: 0 })
      // Once the summer closure 2027 is entered, the year is: 4 + 15 closure days, 1 day topped up to the minimum.
      createClosure(db, leitung, 1, summer2027)
      expect(accountOf(anna, 2027).closureOnly).toEqual(counted(19, 20, 1))
      expect(accountOf(anna, 2027).account).toMatchObject({ entitlement: 20, available: 1 })
      vacation(anna, '2027-03-01', '2027-03-01')
      expect(errorCode(() => vacation(anna, '2027-03-02', '2027-03-02'))).toBe('closure_only_leave')
    })

    it('a closure starting in 2027 makes 2027 entered even when it is a short one', () => {
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      createClosure(db, leitung, 1, { startDate: '2027-01-04', endDate: '2027-01-08', label: 'Neujahr', mode: 'vacation' })
      expect(accountOf(anna, 2027).closureOnly).toEqual(counted(4, 20, 16))
    })
  })

  describe('the contractual entitlement per person („Vertraglicher Urlaubsanspruch“)', () => {
    beforeEach(() => {
      db.update(facilities).set({ tvoedSue: true }).where(eq(facilities.id, 1)).run()
      createClosure(db, leitung, 1, summer)
    })

    it('is „nach TVöD“ by default: the facility\'s TVöD switch (the behaviour so far)', () => {
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      expect(getEmployee(db, 1, anna, today, new Set(PERMISSION_KEYS))).toMatchObject({ closureOnlyContract: 'tvoed', closureOnlyContractDays: null })
      expect(accountOf(anna).closureOnly).toEqual(counted(15, 20, 15, { contractDays: 30, contractSource: 'tvoed' }))
    })

    it('„nur gesetzlicher Mindesturlaub“ tops up to the statutory minimum only, ignoring the TVöD switch and recorded entitlements', () => {
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      expect(setClosureOnlyContract(db, 1, anna, { closureOnlyContract: 'statutory', closureOnlyContractDays: 25 }, leitung))
        .toEqual({ closureOnlyContract: 'statutory', closureOnlyContractDays: null })
      expect(accountOf(anna).closureOnly).toEqual(counted(15, 20, 5))
      expect(accountOf(anna).account).toMatchObject({ entitlement: 20, available: 5 })
      vacation(anna, '2026-11-02', '2026-11-06')
      expect(errorCode(() => vacation(anna, '2026-11-09', '2026-11-09'))).toBe('closure_only_leave')
      // A recorded entitlement from before (28 days) no longer counts either.
      const berta = addEmployee(db, 'Berta')
      setEntitlement(db, 1, berta, 2026, { days: 28, carriedOverDays: 0 }, leitung)
      setClosureOnlyLeave(db, 1, berta, true, 2026, leitung)
      setClosureOnlyContract(db, 1, berta, { closureOnlyContract: 'statutory', closureOnlyContractDays: null }, leitung)
      expect(accountOf(berta).closureOnly).toEqual(counted(15, 20, 5))
    })

    it('„eigener Wert“ tops up to the own value (at least the minimum), pro rata in a year of joining', () => {
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      setClosureOnlyContract(db, 1, anna, { closureOnlyContract: 'own', closureOnlyContractDays: 26 }, leitung)
      expect(accountOf(anna).closureOnly).toEqual(counted(15, 20, 11, { contractDays: 26, contractSource: 'own' }))
      expect(getEmployee(db, 1, anna, today, new Set(PERMISSION_KEYS))).toMatchObject({ closureOnlyContract: 'own', closureOnlyContractDays: 26 })
      // Below the minimum the minimum wins.
      setClosureOnlyContract(db, 1, anna, { closureOnlyContract: 'own', closureOnlyContractDays: 17.5 }, leitung)
      expect(accountOf(anna).closureOnly).toEqual(counted(15, 20, 5, { contractDays: 17.5, contractSource: 'own' }))
      // Joining on 1 August: 5 full months, 24 × 5 / 12 = 10.
      const dora = closureOnlyPerson(db, leitung, { name: 'Dora', validFrom: '2026-08-01' })
      setClosureOnlyContract(db, 1, dora, { closureOnlyContract: 'own', closureOnlyContractDays: 24 }, leitung)
      expect(accountOf(dora).closureOnly).toMatchObject({ contractDays: 10, contractSource: 'own', statutoryMinimum: 8.33 })
      // Back to „nach TVöD“: the own value is dropped.
      expect(setClosureOnlyContract(db, 1, anna, { closureOnlyContract: 'tvoed', closureOnlyContractDays: 26 }, leitung))
        .toEqual({ closureOnlyContract: 'tvoed', closureOnlyContractDays: null })
      expect(accountOf(anna).closureOnly?.contractSource).toBe('tvoed')
    })

    it('cuts the TVöD entitlement by full calendar months of unpaid leave (§ 26 Abs. 2 c), the minimum and the own value by the day share', () => {
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      // „Sonstiges“ from 15 January to 14 April: February and March are full calendar months – 30 × 10 / 12 = 25.
      db.insert(longAbsences).values({
        employeeId: anna, reason: 'other', start: '2026-01-15', end: '2026-04-14', createdAt: 'now', updatedAt: 'now',
      }).run()
      const counted2026 = accountOf(anna).closureOnly!
      expect(counted2026).toMatchObject({ contractDays: 25, contractSource: 'tvoed' })
      // The statutory minimum stays by the day share of the unpaid time (about 3 of 12 months: 20 × 0,75 ≈ 15).
      expect(counted2026.statutoryMinimum).toBeLessThan(16)
      expect(counted2026.statutoryMinimum).toBeGreaterThan(14)
      // The own value keeps the day share as well: 24 × (1 − 3,02 / 12) = 17,97 → 18 (§ 5 Abs. 2 BUrlG rounding).
      setClosureOnlyContract(db, 1, anna, { closureOnlyContract: 'own', closureOnlyContractDays: 24 }, leitung)
      expect(accountOf(anna).closureOnly!.contractDays).toBe(18)
      // A month only partly unpaid cuts nothing from the TVöD entitlement: 1 to 20 March.
      const berta = closureOnlyPerson(db, leitung, { name: 'Berta' })
      db.insert(longAbsences).values({
        employeeId: berta, reason: 'other', start: '2026-03-01', end: '2026-03-20', createdAt: 'now', updatedAt: 'now',
      }).run()
      expect(accountOf(berta).closureOnly).toMatchObject({ contractDays: 30, contractSource: 'tvoed' })
    })

    it('needs a valid own value and the same right as the entitlement', () => {
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      for (const days of [null, -1, 60.5, 20.3, Number.NaN]) {
        expect(errorCode(() => setClosureOnlyContract(db, 1, anna, { closureOnlyContract: 'own', closureOnlyContractDays: days }, leitung)))
          .toBe('closure_only_contract_days')
      }
      const own = addUser(db, 'anna', 'observer', anna)
      expect(errorCode(() => setClosureOnlyContract(db, 1, anna, { closureOnlyContract: 'statutory', closureOnlyContractDays: null }, own))).toBe('own_account')
      expect(errorCode(() => setClosureOnlyContract(db, 1, 999, { closureOnlyContract: 'statutory', closureOnlyContractDays: null }, leitung)))
        .toBe('employee_not_found')
      expect(getEmployee(db, 1, anna, today, new Set(PERMISSION_KEYS))).toMatchObject({ closureOnlyContract: 'tvoed' })
    })
  })

  describe('old week templates holding Urlaub', () => {
    it('are checked like Urlaub entered by hand: refused as a whole beyond the counted entitlement', () => {
      createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      const berta = addEmployee(db, 'Berta')
      const template = createWeekTemplate(db, 1, {
        name: 'Alt', groupId: null, entries: [{ employeeId: berta, weekday: 0, kind: 'shift', templateId: templateId(db, 'F1') }],
      })
      // An old database: Urlaub Monday to Friday for Anna (saving a template filters Urlaub out today).
      for (let weekday = 0; weekday < 5; weekday++) {
        db.insert(weekTemplateEntries).values({ weekTemplateId: template.id, employeeId: anna, weekday, kind: 'code', absenceCodeId: codeId(db, 'vacation') }).run()
      }
      // The 5 days up to the minimum fit …
      expect(applyWeekTemplate(db, leitung, 1, template.id, '2026-11-02').filled).toBe(6)
      expect(accountOf(anna).account.available).toBe(0)
      // … another week does not: refused, nothing of it written (Berta's shift neither).
      const refusal = catchError(() => applyWeekTemplate(db, leitung, 1, template.id, '2026-11-09'))
      expect(refusal?.code).toBe('closure_only_template')
      expect(refusal?.details).toEqual({ name: 'Anna', year: 2026, left: 0 })
      for (const employeeId of [anna, berta]) expect(loadEntries(db, { employeeId, from: '2026-11-09', to: '2026-11-15' })).toEqual([])
      // Over a closure the template writes nothing anyway (closure days are skipped).
      expect(applyWeekTemplate(db, leitung, 1, template.id, '2026-08-03')).toMatchObject({ filled: 0 })
    })
  })

  describe('a help-out day over a closure', () => {
    it('gives the closure day back while helping out and books it again as Urlaub once the help-out goes', () => {
      const krippe = addFacility(db, 'Krippe')
      const leitungB = addUser(db, 'leitung-b', 'admin', null, krippe)
      createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      addHelpOut(db, anna, krippe, 2026, 8)
      expect(accountOf(anna).account.available).toBe(5)
      // Krippe plans Anna on 4 August: the closure booking there is replaced, the leave day is free again.
      applyToCells(db, leitungB, krippe, [{ employeeId: anna, date: '2026-08-04' }], 'replace', { kind: 'shift', templateId: templateId(db, 'F1', krippe) })
      expect(accountOf(anna).closureOnly).toEqual(counted(15, 20, 5))
      expect(accountOf(anna).account.available).toBe(6)
      // Krippe clears the day: the home closure books it again as Urlaub, the account is as before.
      applyToCells(db, leitungB, krippe, [{ employeeId: anna, date: '2026-08-04' }], 'clear', null)
      const day = loadEntries(db, { employeeId: anna, from: '2026-08-04', to: '2026-08-04' })
      expect(day.map(entry => [entry.codeKey, entry.closureId !== null])).toEqual([['vacation', true]])
      expect(accountOf(anna).account.available).toBe(5)
    })

    it('books the closure again even when the freed day was used outside meanwhile (closure bookings are never refused)', () => {
      const krippe = addFacility(db, 'Krippe')
      const leitungB = addUser(db, 'leitung-b', 'admin', null, krippe)
      createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      addHelpOut(db, anna, krippe, 2026, 8)
      applyToCells(db, leitungB, krippe, [{ employeeId: anna, date: '2026-08-04' }], 'replace', { kind: 'shift', templateId: templateId(db, 'F1', krippe) })
      vacation(anna, '2026-11-02', '2026-11-09')
      applyToCells(db, leitungB, krippe, [{ employeeId: anna, date: '2026-08-04' }], 'clear', null)
      // The account is 1 day in the minus; no new Urlaub outside can be added, the existing stays editable.
      expect(accountOf(anna).account.available).toBe(-1)
      expect(errorCode(() => vacation(anna, '2026-11-10', '2026-11-10'))).toBe('closure_only_leave')
      vacation(anna, '2026-11-09', '2026-11-09')
    })
  })

  describe('the year boundary', () => {
    it('carries the days left up to the minimum over like anybody\'s leave, with the notice on remaining leave', () => {
      createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      const annaUser = addUser(db, 'anna', 'observer', anna)
      // 5 days of the top-up are left in 2026 (e.g. sick from October on) …
      expect(accountOf(anna).account.available).toBe(5)
      // … they go into 2027 and can be taken there outside the closures, before 2027's closures are known.
      expect(accountOf(anna, 2027).account).toMatchObject({ carriedOver: 5, entitlement: 0, available: 5 })
      expect(accountOf(anna, 2027).carriedAutomatically).toBe(true)
      expect(getMyLeaveForfeitNotice(db, annaUser, '2026-10-15')).toMatchObject({ year: 2026, days: 5 })
      expect(getLeaveForfeitList(db, 1, 2026, '2026-10-15').rows.filter(row => row.employeeId === anna).map(row => row.days)).toEqual([5])
      vacation(anna, '2027-03-01', '2027-03-05')
      expect(errorCode(() => vacation(anna, '2027-03-08', '2027-03-08'))).toBe('closure_only_leave')
      // Taken in the year after, before the forfeiture date: nothing left to tell then.
      expect(getMyLeaveForfeitNotice(db, annaUser, '2027-01-15')).toBeNull()
    })

    it('carries closure days spent sick over in full, also above the minimum (§ 9 BUrlG), with the notice on remaining leave', () => {
      createClosure(db, leitung, 1, summer)
      createClosure(db, leitung, 1, autumn)
      const clara = closureOnlyPerson(db, leitung, { name: 'Clara' })
      const claraUser = addUser(db, 'clara', 'observer', clara)
      // 3 closure days sick: 25 closure days for a minimum of 20, 22 taken – the 3 are booked as not taken and carry over.
      write(clara, '2026-08-03', '2026-08-05', 'sick')
      expect(accountOf(clara).account.available).toBe(3)
      expect(accountOf(clara, 2027).account.carriedOver).toBe(3)
      // 8 sick: only 17 taken – all 8 carry over (nothing lapses silently on 31 December) …
      write(clara, '2026-08-06', '2026-08-12', 'sick')
      expect(accountOf(clara).account.available).toBe(8)
      expect(accountOf(clara, 2027).account).toMatchObject({ carriedOver: 8, available: 8 })
      // … and the notice on remaining leave and the forfeit list name all of them (the forfeiture rules then apply as for everyone).
      expect(getMyLeaveForfeitNotice(db, claraUser, '2026-10-15')).toMatchObject({ year: 2026, days: 8 })
      expect(getLeaveForfeitList(db, 1, 2026, '2026-10-15').rows.filter(row => row.employeeId === clara).map(row => row.days)).toEqual([8])
      // They can be taken outside the closures in 2027.
      vacation(clara, '2027-03-01', '2027-03-10')
      expect(errorCode(() => vacation(clara, '2027-03-11', '2027-03-11'))).toBe('closure_only_leave')
    })

    it('carries closure days under Mutterschutz or Beschäftigungsverbot over (§ 24 MuSchG)', () => {
      createClosure(db, leitung, 1, autumn)
      const clara = closureOnlyPerson(db, leitung, { name: 'Clara' })
      // Mutterschutz from 3 August: the closure skips those days (private absence), so they are not taken.
      for (const date of datesBetween('2026-08-03', '2026-08-21')) {
        db.insert(entries).values({ employeeId: clara, date, kind: 'code', absenceCodeId: codeId(db, 'maternity'), updatedAt: 'now' }).run()
      }
      db.insert(entries).values({ employeeId: clara, date: '2026-08-24', kind: 'code', absenceCodeId: codeId(db, 'employment_ban'), updatedAt: 'now' }).run()
      createClosure(db, leitung, 1, { ...summer, endDate: '2026-08-24' })
      // 26 closure days (25 + 24 August) for a minimum of 20; 10 taken in the autumn – 16 left, all carried over.
      expect(accountOf(clara).closureOnly).toEqual(counted(26, 20, 0))
      expect(accountOf(clara).account).toMatchObject({ entitlement: 26, available: 16 })
      expect(accountOf(clara, 2027).account.carriedOver).toBe(16)
    })

    it('lets the leave of the next year use the carried-over days first – closure leave too, as for everyone', () => {
      const berta = addEmployee(db, 'Berta')
      const bertaUser = addUser(db, 'berta', 'observer', berta)
      setEntitlement(db, 1, berta, 2026, { days: 20, carriedOverDays: 0 }, leitung)
      createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      const annaUser = addUser(db, 'anna', 'observer', anna)
      // Both have 5 days of 2026 left (Berta took the summer closure as well).
      expect(accountOf(anna).account.available).toBe(5)
      expect(accountOf(berta).account.available).toBe(5)
      // A closure in January 2027 (4 days, 6 January is a public holiday) is the older leave's first: 1 day is left to lapse.
      createClosure(db, leitung, 1, { startDate: '2027-01-04', endDate: '2027-01-08', label: 'Neujahr', mode: 'vacation' })
      expect(getMyLeaveForfeitNotice(db, annaUser, '2027-01-15')).toMatchObject({ year: 2026, days: 1 })
      expect(getMyLeaveForfeitNotice(db, bertaUser, '2027-01-15')).toMatchObject({ year: 2026, days: 1 })
      // The account itself is not changed by the order: 2027 counts its own entitlement (4 closure days + 16 up to the
      // minimum) and the 5 carried over, minus the 4 planned.
      expect(accountOf(anna, 2027).account).toMatchObject({ carriedOver: 5, entitlement: 20, planned: 4, available: 21 })
    })

    it('carries nothing across a year without employment (a person starting later inherits no old rest)', () => {
      // Entitlement recorded for 2025 (30 days, nothing taken), but employed only from 2027 on with the setting.
      const emil = addEmployee(db, 'Emil', { validFrom: '2027-01-01' })
      setEntitlement(db, 1, emil, 2025, { days: 30, carriedOverDays: 0 }, leitung)
      setClosureOnlyLeave(db, 1, emil, true, 2026, leitung)
      createClosure(db, leitung, 1, summer2027)
      // 2025 and 2026 have no employment: nothing reaches 2027 (it was 30 before); the recorded 30 days stay the contract.
      expect(accountOf(emil, 2027).account).toMatchObject({ carriedOver: 0, entitlement: 30 })
      // The same for a recorded year without the setting.
      const fritz = addEmployee(db, 'Fritz', { validFrom: '2027-01-01' })
      setEntitlement(db, 1, fritz, 2026, { days: 30, carriedOverDays: 4 }, leitung)
      setEntitlement(db, 1, fritz, 2027, { days: 30, carriedOverDays: 0 }, leitung)
      expect(accountOf(fritz, 2027).account).toMatchObject({ carriedOver: 0, entitlement: 30 })
    })

    it('keeps the Elternzeit protection of the remaining leave as for everyone', () => {
      createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      const other = addEmployee(db, 'Berta')
      setEntitlement(db, 1, other, 2026, { days: 20, carriedOverDays: 0 }, leitung)
      for (const employeeId of [anna, other]) {
        db.insert(parentalLeaves).values({
          employeeId, childBirthDate: '2026-09-01', start: '2026-11-01', end: '2027-10-31', createdAt: 'now', updatedAt: 'now',
        }).run()
      }
      const protectedUntil = accountOf(anna).parentalLeaveProtectedUntil
      expect(protectedUntil).not.toBeNull()
      expect(protectedUntil).toBe(accountOf(other).parentalLeaveProtectedUntil)
    })
  })
})

function catchError(fn: () => unknown): ServiceError | null {
  try {
    fn()
    return null
  }
  catch (error) {
    if (error instanceof ServiceError) return error
    throw error
  }
}

function datesBetween(from: string, to: string): string[] {
  const dates: string[] = []
  for (let day = new Date(`${from}T12:00:00Z`); day <= new Date(`${to}T12:00:00Z`); day.setUTCDate(day.getUTCDate() + 1)) {
    dates.push(day.toISOString().slice(0, 10))
  }
  return dates
}
