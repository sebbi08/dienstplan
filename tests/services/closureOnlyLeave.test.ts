import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { longAbsences } from '../../server/db/schema'
import { createClosure, updateClosure } from '../../server/services/closures'
import { createEmployee, getEmployee, setClosureOnlyLeave, setEntitlement } from '../../server/services/employees'
import { applyToCells } from '../../server/services/entries'
import { getLeaveAccount } from '../../server/services/leave'
import { enterLeave } from '../../server/services/leaveEntries'
import { addLeaveExtraDays } from '../../server/services/leaveExtraDays'
import { getLeaveForfeitList, getMyLeaveForfeitNotice } from '../../server/services/leaveForfeit'
import { createLeaveRequest, decideLeaveRequest, previewLeaveRequest, setLeaveModule } from '../../server/services/leaveRequests'
import { loadEntries } from '../../server/services/queries'
import { ServiceError } from '../../server/lib/errors'
import { PERMISSION_KEYS } from '../../shared/domain/permissions'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, codeId, createTestDb, errorCode, makePlanner } from '../helpers/fixtures'

// Facility 1 lies in Baden-Württemberg; TVöD SuE is on (24 and 31 December paid free). 2026-08-03 and 2026-11-02 are
// Mondays without public holidays around them.
const summer = { startDate: '2026-08-03', endDate: '2026-08-21', label: 'Sommer', mode: 'vacation' as const }
const today = '2026-10-07'

function closureOnlyPerson(db: Db, leitung: SessionUser, input: { name: string; validFrom?: string; workdays?: number }): number {
  return createEmployee(db, leitung, 1, {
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
  })
  const accountOf = (employeeId: number, year = 2026) => getLeaveAccount(db, employeeId, year, today)
  const vacation = (employeeId: number, from: string, to: string) =>
    applyToCells(db, leitung, 1, datesBetween(from, to).map(date => ({ employeeId, date })), 'replace', { kind: 'code', codeId: codeId(db, 'vacation') })

  describe('the counted entitlement', () => {
    it('is the closure days of a 5-day week, topped up to the statutory minimum', () => {
      createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      const account = accountOf(anna)
      expect(account.closureOnly).toEqual({ closureDays: 15, statutoryMinimum: 20, shortfall: 5 })
      expect(account.account).toMatchObject({ entitlement: 20, carriedOver: 0, taken: 15, planned: 0, available: 5 })
      expect(account.hasEntitlement).toBe(true)
      // The closure days are booked as Urlaub exactly as for everyone.
      expect(loadEntries(db, { employeeId: anna, codeKey: 'vacation' })).toHaveLength(15)
    })

    it('counts only the working days of a part-time pattern (Monday to Wednesday)', () => {
      createClosure(db, leitung, 1, summer)
      const berta = closureOnlyPerson(db, leitung, { name: 'Berta', workdays: 0b0000111 })
      // 3 weeks × 3 days; minimum 24 × 3 / 6 = 12.
      expect(accountOf(berta).closureOnly).toEqual({ closureDays: 9, statutoryMinimum: 12, shortfall: 3 })
      expect(accountOf(berta).account.entitlement).toBe(12)
    })

    it('needs no top-up when the closures give at least the minimum', () => {
      createClosure(db, leitung, 1, summer)
      createClosure(db, leitung, 1, { startDate: '2026-10-26', endDate: '2026-11-06', label: 'Herbst', mode: 'vacation' })
      const clara = closureOnlyPerson(db, leitung, { name: 'Clara' })
      expect(accountOf(clara).closureOnly).toEqual({ closureDays: 25, statutoryMinimum: 20, shortfall: 0 })
      expect(accountOf(clara).account).toMatchObject({ entitlement: 25, available: 0 })
    })

    it('counts only closures within the employment and the pro-rata minimum of a mid-year entry', () => {
      createClosure(db, leitung, 1, { startDate: '2026-04-07', endDate: '2026-04-10', label: 'Ostern', mode: 'vacation' })
      createClosure(db, leitung, 1, { startDate: '2026-11-02', endDate: '2026-11-06', label: 'Herbst', mode: 'vacation' })
      const dora = closureOnlyPerson(db, leitung, { name: 'Dora', validFrom: '2026-08-01' })
      // Joining after 1 July: 5 full months, 20 × 5 / 12 = 8,33 (§ 5 BUrlG); the Easter closure lies before the entry.
      expect(accountOf(dora).closureOnly).toEqual({ closureDays: 5, statutoryMinimum: 8.33, shortfall: 3.33 })
      expect(accountOf(dora).account.entitlement).toBe(8.33)
      // Not employed in 2025: no account.
      expect(accountOf(dora, 2025).closureOnly).toBeNull()
      expect(accountOf(dora, 2025).hasEntitlement).toBe(false)
    })

    it('follows a changed closure right away', () => {
      const closure = createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      updateClosure(db, leitung, 1, closure.id, { ...summer, endDate: '2026-08-14' })
      expect(accountOf(anna).closureOnly).toEqual({ closureDays: 10, statutoryMinimum: 20, shortfall: 10 })
      updateClosure(db, leitung, 1, closure.id, { ...summer, endDate: '2026-09-04' })
      expect(accountOf(anna).closureOnly).toEqual({ closureDays: 25, statutoryMinimum: 20, shortfall: 0 })
      expect(accountOf(anna).account).toMatchObject({ entitlement: 25, taken: 25, available: 0 })
      // Closure-day mode takes no leave: nothing counted.
      updateClosure(db, leitung, 1, closure.id, { ...summer, mode: 'closure_day' })
      expect(accountOf(anna).closureOnly).toEqual({ closureDays: 0, statutoryMinimum: 20, shortfall: 20 })
    })

    it('leaves out the days of Langzeitkrank: no leave is used there, the top-up grows', () => {
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      db.insert(longAbsences).values({
        employeeId: anna, reason: 'sick', start: '2026-08-10', end: '2026-08-14', createdAt: 'now', updatedAt: 'now',
      }).run()
      createClosure(db, leitung, 1, summer)
      const account = accountOf(anna)
      expect(account.closureOnly).toEqual({ closureDays: 10, statutoryMinimum: 20, shortfall: 10 })
      // The closure booked only the 10 other days; the account counts them against the 20.
      expect(account.account).toMatchObject({ entitlement: 20, taken: 10, available: 10 })
    })

    it('ignores recorded entitlements and refuses to record one meanwhile; switching back reads them again', () => {
      createClosure(db, leitung, 1, summer)
      const anna = addEmployee(db, 'Anna')
      setEntitlement(db, 1, anna, 2026, { days: 30, carriedOverDays: 4 }, leitung)
      setClosureOnlyLeave(db, 1, anna, true, leitung)
      expect(accountOf(anna).account).toMatchObject({ entitlement: 20, carriedOver: 0 })
      expect(errorCode(() => setEntitlement(db, 1, anna, 2026, { days: 28, carriedOverDays: 0 }, leitung))).toBe('closure_only_entitlement')
      expect(getEmployee(db, 1, anna, today, new Set(PERMISSION_KEYS)).closureOnlyLeave).toBe(true)
      setClosureOnlyLeave(db, 1, anna, false, leitung)
      expect(accountOf(anna).account).toMatchObject({ entitlement: 30, carriedOver: 4 })
      expect(accountOf(anna).closureOnly).toBeNull()
    })

    it('is switched by who may save the entitlement, never on the own record by a Mitarbeiter', () => {
      const anna = addEmployee(db, 'Anna')
      const own = addUser(db, 'anna', 'observer', anna)
      expect(errorCode(() => setClosureOnlyLeave(db, 1, anna, true, own))).toBe('own_account')
      expect(errorCode(() => setClosureOnlyLeave(db, 1, 999, true, leitung))).toBe('employee_not_found')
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
      createClosure(db, leitung, 1, { startDate: '2026-10-26', endDate: '2026-10-30', label: 'Herbst', mode: 'vacation' })
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      expect(accountOf(anna).account.available).toBe(0)
      expect(errorCode(() => vacation(anna, '2026-11-02', '2026-11-02'))).toBe('closure_only_leave')
      addLeaveExtraDays(db, leitung, 1, anna, { year: 2026, days: 1, reason: 'Dank für Sommerfest' })
      vacation(anna, '2026-11-02', '2026-11-02')
      expect(accountOf(anna).account).toMatchObject({ entitlement: 20, extraDays: 1, available: 0 })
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
    })
  })

  describe('the year boundary', () => {
    it('carries nothing over and gives no notice on remaining leave', () => {
      createClosure(db, leitung, 1, summer)
      const anna = closureOnlyPerson(db, leitung, { name: 'Anna' })
      const annaUser = addUser(db, 'anna', 'observer', anna)
      // 5 days of the top-up are left in 2026 …
      expect(accountOf(anna).account.available).toBe(5)
      // … but 2027 starts with 0 carried over (and its own minimum, no closures yet).
      expect(accountOf(anna, 2027).account).toMatchObject({ carriedOver: 0, entitlement: 20 })
      expect(accountOf(anna, 2027).carriedAutomatically).toBe(false)
      expect(getMyLeaveForfeitNotice(db, annaUser, '2026-10-15')).toBeNull()
      expect(getLeaveForfeitList(db, 1, 2026, '2026-10-15').rows.filter(row => row.employeeId === anna)).toEqual([])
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
