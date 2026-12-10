import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { employees, longAbsences } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { getBalanceOverview } from '../../server/services/balances'
import { createClosure } from '../../server/services/closures'
import { saveEarlySickLeave } from '../../server/services/earlySickLeaves'
import { addAdjustment, createEmployee, setEntitlement } from '../../server/services/employees'
import { applyToCells } from '../../server/services/entries'
import { getLeaveAccount } from '../../server/services/leave'
import { addLeaveExtraDays } from '../../server/services/leaveExtraDays'
import { getTimeMonth, stamp } from '../../server/services/timeTracking'
import { getTimePage, seesLeaveOf } from '../../server/services/timeSummary'
import { dateRange } from '../../shared/domain/dates'
import { PERMISSION_KEYS, type PermissionKey } from '../../shared/domain/permissions'
import { monthDelta, monthSpanUntil } from '../../shared/domain/timeSummary'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, codeId, createTestDb, permissionsOf, templateId } from '../helpers/fixtures'

// 2026-10-05 … 2026-10-09 is a Monday-to-Friday week without public holidays; Anna (39 h) has a daily target of 7:48 (468).
const week = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09']
const TARGET = 468

describe('the month change of the summary (pure)', () => {
  it('counts from the 1st to the last counted day: none for a future month or before the 1st, the month end for a past one', () => {
    expect(monthSpanUntil(2026, 10, '2026-10-07')).toBe('2026-10-07')
    expect(monthSpanUntil(2026, 10, '2026-11-15')).toBe('2026-10-31')
    expect(monthSpanUntil(2026, 12, '2026-10-07')).toBeNull()
    // With time tracking on the 1st: the balance ends yesterday, in the month before.
    expect(monthSpanUntil(2026, 10, '2026-09-30')).toBeNull()
  })

  it('sums Ist − Soll of the days the hours account counts, up to the last counted day', () => {
    const days = [
      { date: '2026-10-01', inBalance: false, counted: 0, target: TARGET },
      { date: '2026-10-02', inBalance: true, counted: 500, target: TARGET },
      { date: '2026-10-03', inBalance: true, counted: 400, target: TARGET },
      { date: '2026-10-04', inBalance: true, counted: 0, target: TARGET },
    ]
    expect(monthDelta(days, '2026-10-03')).toBe(32 - 68)
    expect(monthDelta(days, null)).toBeNull()
    // Only days before „Stundenkonto ab“ so far: nothing counted yet, not „±0:00“.
    expect(monthDelta(days, '2026-10-01')).toBeNull()
  })
})

describe('the summary above the time sheet', () => {
  let db: Db
  let leitung: SessionUser
  let anna: number
  const shifts = (dates: string[]) =>
    applyToCells(db, leitung, 1, dates.map(date => ({ employeeId: anna, date })), 'replace', { kind: 'shift', templateId: templateId(db, 'M') })
  const vacation = (dates: string[]) =>
    applyToCells(db, leitung, 1, dates.map(date => ({ employeeId: anna, date })), 'replace', { kind: 'code', codeId: codeId(db, 'vacation') })
  const page = (year: number, month: number, today: string, withLeave = true) => getTimePage(db, 1, anna, year, month, today, 600, true, withLeave)

  beforeEach(() => {
    db = createTestDb()
    leitung = addUser(db, 'leitung', 'admin')
    anna = addEmployee(db, 'Anna', { validFrom: '2026-10-05' })
  })

  it('without time tracking: the balance and the month change count until today, from the plan', () => {
    shifts(week)
    const { summary } = page(2026, 10, '2026-10-07')
    const [balance] = getBalanceOverview(db, 1, 2026, 10, '2026-10-07')
    // M credits 7:45 (465): 05.–07.10. each −3.
    expect(summary.balance).toBe(balance!.today)
    expect(summary.balanceUntil).toBe('2026-10-07')
    expect(summary.monthDelta).toBe(3 * (465 - TARGET))
    expect(summary.monthUntil).toBe('2026-10-07')
  })

  it('with time tracking: both end yesterday, the month change leaves out bookings and matches the sheet', () => {
    shifts(week)
    setTimeTrackingFrom(db, 1, '2026-10-05')
    stamp(db, anna, 'in', 'self', new Date('2026-10-05T05:00:00Z')) // 7:00
    stamp(db, anna, 'out', 'self', new Date('2026-10-05T14:30:00Z')) // 16:30 → 570 min
    addAdjustment(db, 1, anna, { date: '2026-10-06', minutes: 120, reason: 'Korrektur' })
    const result = page(2026, 10, '2026-10-07')
    const [balance] = getBalanceOverview(db, 1, 2026, 10, '2026-10-07')
    expect(result.summary.balance).toBe(balance!.today)
    expect(result.summary.balanceUntil).toBe('2026-10-06')
    // 05.10.: 570 − 468; 06.10.: nothing stamped → −468; today not yet.
    expect(result.summary.monthDelta).toBe((570 - TARGET) - TARGET)
    expect(result.summary.monthDelta).toBe(balance!.today - balance!.previousMonthEnd - 120)
    expect(result.summary.monthUntil).toBe('2026-10-06')
    // The sheet's own days add up to it (Ist − Soll of the days the account counts).
    const sheet = result.days.filter(day => day.inBalance && day.date <= '2026-10-06').reduce((sum, day) => sum + day.counted - day.target, 0)
    expect(result.summary.monthDelta).toBe(sheet)
  })

  it('a past month counts until its end, exactly the totals of the printed sheet and the account’s month change', () => {
    shifts(week)
    addAdjustment(db, 1, anna, { date: '2026-10-20', minutes: -60, reason: 'Auszahlung' })
    const result = page(2026, 10, '2026-11-10')
    const printed = result.days.filter(day => day.inBalance).reduce((sum, day) => sum + day.counted - day.target, 0)
    expect(result.summary.monthUntil).toBe('2026-10-31')
    expect(result.summary.monthDelta).toBe(printed)
    const [october] = getBalanceOverview(db, 1, 2026, 10, '2026-11-10')
    expect(result.summary.monthDelta).toBe(october!.monthEnd - october!.previousMonthEnd + 60)
    // The current balance stays „Stand heute“ whatever month is shown.
    expect(result.summary.balance).toBe(october!.today)
  })

  it('a future month has no times yet', () => {
    const { summary } = page(2026, 12, '2026-10-07')
    expect(summary.monthDelta).toBeNull()
    expect(summary.monthUntil).toBeNull()
  })

  it('a month before the hours account starts has no times either (not „±0:00“)', () => {
    // Anna's weekly hours start on 2026-10-05: September is not in the account.
    const { summary } = page(2026, 9, '2026-10-07')
    expect(summary.monthDelta).toBeNull()
    expect(summary.monthUntil).toBeNull()
  })

  it('without the summary flag the sheet is the plain time month (the printed sheet)', () => {
    shifts(week)
    const sheet = getTimeMonth(db, 1, anna, 2026, 10, '2026-10-07', 600, true)
    const { summary, ...rest } = page(2026, 10, '2026-10-07')
    expect(summary).toBeDefined()
    expect(rest).toEqual(sheet)
  })

  it('shows the leave of the month’s year: entitlement, carry-over, extra days, taken and planned in the month, free', () => {
    setEntitlement(db, 1, anna, 2026, { days: 30, carriedOverDays: 2 })
    addLeaveExtraDays(db, leitung, 1, anna, { year: 2026, days: 1, reason: 'Dank' })
    vacation(week)
    vacation(['2026-11-02'])
    const { summary } = page(2026, 10, '2026-10-07')
    const account = getLeaveAccount(db, anna, 2026, '2026-10-07').account
    expect(summary.leave).toEqual({
      year: 2026, hasEntitlement: true, entitlement: 30, carriedOver: 2, extraDays: 1,
      takenInMonth: 2, plannedInMonth: 3, available: account.available, closureOnly: null,
    })
    expect(summary.leave!.available).toBe(30 + 2 + 1 - 6)
    // November: nothing taken yet, one day planned; December: nothing.
    expect(page(2026, 11, '2026-10-07').summary.leave).toMatchObject({ takenInMonth: 0, plannedInMonth: 1 })
    expect(page(2026, 12, '2026-10-07').summary.leave).toMatchObject({ takenInMonth: 0, plannedInMonth: 0 })
    // Looked at later, the October days are all taken.
    expect(page(2026, 10, '2026-11-10').summary.leave).toMatchObject({ takenInMonth: 5, plannedInMonth: 0 })
  })

  it('says when the year has no entitlement', () => {
    const { summary } = page(2026, 10, '2026-10-07')
    expect(summary.leave).toMatchObject({ year: 2026, hasEntitlement: false })
  })

  it('„Urlaub nur an Schließtagen“: the counted entitlement as the leave account presents it', () => {
    createClosure(db, leitung, 1, { startDate: '2026-08-03', endDate: '2026-08-21', label: 'Sommer', mode: 'vacation' })
    const berta = createEmployee(db, leitung, 1, {
      name: 'Berta', shortName: '', weeklyMinutes: 2340, validFrom: '2026-01-01', closureOnlyLeave: true,
    })
    const { summary } = getTimePage(db, 1, berta, 2026, 8, '2026-10-07', 600, true, true)
    const account = getLeaveAccount(db, berta, 2026, '2026-10-07')
    expect(summary.leave).toMatchObject({
      entitlement: 20, takenInMonth: 15, plannedInMonth: 0, available: 5, closureOnly: account.closureOnly,
    })
    expect(summary.leave!.closureOnly).toMatchObject({ closureDays: 15, shortfall: 5 })
  })

  it('leaves the leave out for viewers who may not see the person’s leave account', () => {
    setEntitlement(db, 1, anna, 2026, { days: 30, carriedOverDays: 0 })
    expect(page(2026, 10, '2026-10-07', false).summary.leave).toBeNull()
  })

  it('counts half a leave day on 24 December where the facility counts it so, as the account does', () => {
    setEntitlement(db, 1, anna, 2026, { days: 30, carriedOverDays: 0 })
    vacation(dateRange('2026-12-21', '2026-12-24'))
    const { summary } = page(2026, 12, '2026-12-28')
    const account = getLeaveAccount(db, anna, 2026, '2026-12-28').account
    expect(summary.leave!.takenInMonth).toBe(account.taken)
    expect(summary.leave!.available).toBe(account.available)
  })
})

describe('today’s worked time on the time page (row „Ist“ and „mit heute“)', () => {
  // Wednesday 2026-12-09, 14:30 in Berlin (CET = UTC+1); tracking from Monday 07.12.
  const TODAY = '2026-12-09'
  const NOW = 14 * 60 + 30
  const at = (time: string) => new Date(`${TODAY}T${time}:00+01:00`)
  let db: Db
  let leitung: SessionUser
  let anna: number
  const page = (month = 12) => getTimePage(db, 1, anna, 2026, month, TODAY, NOW, true, false)
  const todayRow = (month = 12) => page(month).days.find(day => day.date === TODAY)!

  beforeEach(() => {
    db = createTestDb()
    leitung = addUser(db, 'leitung', 'admin')
    anna = addEmployee(db, 'Anna', { validFrom: '2026-12-07' })
    applyToCells(db, leitung, 1, ['2026-12-07', '2026-12-08', TODAY].map(date => ({ employeeId: anna, date })), 'replace', { kind: 'shift', templateId: templateId(db, 'M') })
    setTimeTrackingFrom(db, 1, '2026-12-07')
  })

  it('shows nothing extra while nothing is recorded today', () => {
    const result = page()
    expect(result.days.find(day => day.date === TODAY)!.todayRecorded).toBeNull()
    expect(result.summary.balanceWithToday).toBeNull()
    // Other days never carry it.
    expect(result.days.filter(day => day.todayRecorded !== null)).toEqual([])
  })

  it('counts an open record until now and marks it, without „mit heute“ and without changing the account', () => {
    const before = page()
    stamp(db, anna, 'in', 'self', at('07:00'))
    const result = page()
    const row = result.days.find(day => day.date === TODAY)!
    expect(row.todayRecorded).toEqual({ minutes: NOW - 420, open: true })
    // The sheet's own figures for today stay as before: Ist of closed records only, credited from the plan.
    expect(row).toMatchObject({ usesRecords: false, recordedMinutes: 0, counted: 465 })
    expect(result.summary.balanceWithToday).toBeNull()
    expect(result.summary).toMatchObject({ balance: before.summary.balance, monthDelta: before.summary.monthDelta, balanceUntil: '2026-12-08' })
  })

  it('adds today’s Ist − Soll as „mit heute“ once nothing is open; the balance tiles stay until yesterday', () => {
    stamp(db, anna, 'in', 'self', at('07:00'))
    stamp(db, anna, 'out', 'self', at('14:00'))
    const result = page()
    expect(result.days.find(day => day.date === TODAY)!.todayRecorded).toEqual({ minutes: 420, open: false })
    const [balance] = getBalanceOverview(db, 1, 2026, 12, TODAY)
    expect(result.summary.balance).toBe(balance!.today)
    // 07. and 08.12. nothing stamped: −2 × 468 until yesterday; today 7:00 worked against 7:48.
    expect(result.summary.balance).toBe(-2 * TARGET)
    expect(result.summary.balanceWithToday).toBe(-2 * TARGET + (420 - TARGET))
    expect(result.summary.monthDelta).toBe(-2 * TARGET)
    // The balance tile is month-independent: also on another month.
    expect(page(11).summary.balanceWithToday).toBe(result.summary.balanceWithToday)
    expect(page(11).days.every(day => day.todayRecorded === null)).toBe(true)
  })

  it('counts the planned break with automatic breaks, and a whole-day absence credits only the target', () => {
    db.update(employees).set({ breakMode: 'auto' }).where(eq(employees.id, anna)).run()
    stamp(db, anna, 'in', 'self', at('07:00'))
    stamp(db, anna, 'out', 'self', at('14:00'))
    // „Ist“ stays gross like on the other days; „mit heute“ credits 7 h present minus the planned 30 min of M.
    expect(todayRow().todayRecorded).toEqual({ minutes: 420, open: false })
    expect(page().summary.balanceWithToday).toBe(-2 * TARGET + (390 - TARGET))
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: TODAY }], 'replace', { kind: 'code', codeId: codeId(db, 'vacation') })
    expect(page().summary.balanceWithToday).toBe(-2 * TARGET)
  })

  it('is null without active time tracking or before „Zeiterfassung ab“', () => {
    stamp(db, anna, 'in', 'self', at('07:00'))
    stamp(db, anna, 'out', 'self', at('14:00'))
    setTimeTrackingFrom(db, 1, '2026-12-10')
    expect(todayRow().todayRecorded).toBeNull()
    expect(page().summary.balanceWithToday).toBeNull()
  })

  it('„Im Dienst erkrankt“ today: the plan counts in full, the stamped time stays the row’s „Ist“ without a difference', () => {
    stamp(db, anna, 'in', 'self', at('07:00'))
    stamp(db, anna, 'out', 'self', at('10:00'))
    saveEarlySickLeave(db, leitung, 1, { employeeId: anna, date: TODAY, leftAt: 600 }, at('14:30'))
    const result = page()
    expect(result.days.find(day => day.date === TODAY)!.todayRecorded).toEqual({ minutes: 180, open: false })
    // M credits 7:45 (465) whatever was stamped.
    expect(result.summary.balanceWithToday).toBe(-2 * TARGET + (465 - TARGET))
  })

  it('Langzeitkrank from today credits the target: „mit heute“ equals the balance', () => {
    stamp(db, anna, 'in', 'self', at('07:00'))
    stamp(db, anna, 'out', 'self', at('14:00'))
    db.insert(longAbsences).values({ employeeId: anna, reason: 'sick', start: TODAY, end: null, createdAt: 'x', updatedAt: 'x' }).run()
    expect(page().summary.balanceWithToday).toBe(-2 * TARGET)
  })

  it('home office only today counts as recorded up to now, in the row and – once it is over – in „mit heute“', () => {
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: TODAY }], 'replace', { kind: 'shift', templateId: templateId(db, 'M'), homeOffice: true })
    // 14:30: 7:45–14:30 without the planned break 11:40–12:10, still going on – no „mit heute“ yet.
    const during = page()
    expect(during.days.find(day => day.date === TODAY)!.todayRecorded).toEqual({ minutes: 375, open: true })
    expect(during.summary.balanceWithToday).toBeNull()
    // 17:00: 7:45–16:00 without the break, over.
    const result = getTimePage(db, 1, anna, 2026, 12, TODAY, 17 * 60, true, false)
    expect(result.days.find(day => day.date === TODAY)!.todayRecorded).toEqual({ minutes: 465, open: false })
    expect(result.summary.balanceWithToday).toBe(-2 * TARGET + (465 - TARGET))
  })

  it('is null before „Stundenkonto ab“ (it would only repeat the balance); the row still shows „Ist“', () => {
    stamp(db, anna, 'in', 'self', at('07:00'))
    stamp(db, anna, 'out', 'self', at('14:00'))
    db.update(employees).set({ balanceFrom: '2026-12-10' }).where(eq(employees.id, anna)).run()
    const result = page()
    expect(result.summary.balanceWithToday).toBeNull()
    expect(result.days.find(day => day.date === TODAY)!.todayRecorded).toEqual({ minutes: 420, open: false })
  })

  it('is null for a person no longer employed today', () => {
    const bea = addEmployee(db, 'Bea', { validFrom: '2026-12-07', leftOn: '2026-12-08' })
    stamp(db, bea, 'in', 'self', at('07:00'))
    stamp(db, bea, 'out', 'self', at('14:00'))
    const result = getTimePage(db, 1, bea, 2026, 12, TODAY, NOW, true, false)
    expect(result.days.find(day => day.date === TODAY)!.todayRecorded).toBeNull()
    expect(result.summary.balanceWithToday).toBeNull()
  })
})

describe('who sees the leave numbers', () => {
  const viewer = (permissions: Iterable<PermissionKey>, employeeId: number | null = null, role: SessionUser['role'] = 'admin') =>
    ({ role, employeeId, permissions: new Set(permissions) })

  it('whoever may see the leave overview, and everybody their own; never the tablet', () => {
    expect(seesLeaveOf(viewer(permissionsOf('admin')), 7)).toBe(true)
    const withoutOverview = PERMISSION_KEYS.filter(key => key !== 'leave.overview')
    expect(seesLeaveOf(viewer(withoutOverview), 7)).toBe(false)
    expect(seesLeaveOf(viewer(withoutOverview, 7), 7)).toBe(true)
    expect(seesLeaveOf(viewer(PERMISSION_KEYS, null, 'terminal'), 7)).toBe(false)
  })
})
