import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { accessLog, changeLog, timeRecords, vacationStampDays } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { setEntitlement, setStampingOptions } from '../../server/services/employees'
import { applyToCells } from '../../server/services/entries'
import { getLeaveAccount } from '../../server/services/leave'
import { setLeaveCounting } from '../../server/services/leaveCounting'
import { getMyTime } from '../../server/services/myTime'
import { myOpenItems } from '../../server/services/openItems'
import { getMonthPlan } from '../../server/services/plan'
import { releaseMonth } from '../../server/services/release'
import { createRecord, getTimeMonth } from '../../server/services/timeTracking'
import {
  acknowledgeVacationStamp, countedVacationDates, openVacationStamps, returnVacationDay, undoVacationReturn,
} from '../../server/services/vacationStamps'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, codeId, createTestDb, errorCode, refreshPermissions, templateId } from '../helpers/fixtures'

/**
 * „Flexible Arbeitszeit“ and „An einem Urlaubstag gestempelt“ / „Urlaubstag zurückgeben“ (docs/BETRIEB.md): the
 * services behind the Zeiterfassung, the hours account, the leave account and „Offen für dich“.
 */
const TODAY = '2026-12-28'
const NOW = new Date('2026-12-28T10:00:00Z')

describe('days stamped on Urlaub', () => {
  let db: Db
  let leitung: SessionUser
  let provider: SessionUser
  let anna: number
  beforeEach(() => {
    db = createTestDb()
    leitung = addUser(db, 'leitung', 'admin')
    provider = addUser(db, 'traeger', 'provider')
    anna = addEmployee(db, 'Anna', { validFrom: '2026-01-01' })
    setTimeTrackingFrom(db, 1, '2026-12-01')
    setEntitlement(db, 1, anna, 2026, { days: 30, carriedOverDays: 0 })
  })
  const vacation = (dates: string[], employeeId = anna) => applyToCells(
    db, provider, 1, dates.map(date => ({ employeeId, date })), 'replace', { kind: 'code', codeId: codeId(db, 'vacation') },
  )
  const record = (date: string, start: number, end: number, employeeId = anna) =>
    createRecord(db, leitung, 1, { employeeId, date, start, end }, NOW)
  const timeDay = (date: string) => getTimeMonth(db, 1, anna, 2026, 12, TODAY).days.find(day => day.date === date)!
  const available = () => getLeaveAccount(db, anna, 2026, TODAY).account.available

  it('shows the hint with the stamped minutes, for every employee (not only with „Flexible Arbeitszeit“)', () => {
    vacation(['2026-12-08'])
    record('2026-12-08', 480, 675) // 3:15
    expect(timeDay('2026-12-08').vacationStamp).toEqual({ minutes: 195, state: 'open', by: null, at: null })
    expect(timeDay('2026-12-08').extraMinutes).toBe(0)
    expect(timeDay('2026-12-07').vacationStamp).toBeNull()
  })

  it('gives the leave day back: +1 in the leave account, the stamped time in the hours account, the plan stays', () => {
    vacation(['2026-12-08', '2026-12-09'])
    record('2026-12-08', 480, 675)
    const before = available()
    const creditBefore = timeDay('2026-12-08').counted
    returnVacationDay(db, leitung, 1, anna, '2026-12-08', NOW)
    expect(available()).toBe(before + 1)
    expect(countedVacationDates(db, anna, '2026-12-01', '2026-12-31')).toEqual(['2026-12-09'])
    expect(timeDay('2026-12-08')).toMatchObject({ counted: 195, vacationStamp: { state: 'returned', by: 'leitung' } })
    expect(creditBefore).toBe(468)
    // The plan entry stays, marked „(zurückgegeben)“.
    const entry = getMonthPlan(db, leitung, 1, 2026, 12, TODAY).entries.find(candidate => candidate.employeeId === anna && candidate.date === '2026-12-08')
    expect(entry).toMatchObject({ codeKey: 'vacation', leaveReturned: true })
    expect(db.select().from(accessLog).all().some(row => row.detail === 'Urlaubstag zurückgegeben')).toBe(true)
    // Undone: the day counts as Urlaub again.
    undoVacationReturn(db, leitung, 1, anna, '2026-12-08', NOW)
    expect(available()).toBe(before)
    expect(timeDay('2026-12-08').vacationStamp?.state).toBe('open')
    expect(errorCode(() => undoVacationReturn(db, leitung, 1, anna, '2026-12-08', NOW))).toBe('vacation_return_not_found')
  })

  it('gives half a day back on 24 December where it weighs half', () => {
    setLeaveCounting(db, 1, { tvoedSue: false, eveLeave: 'half' }, provider, new Date('2026-11-19T10:00:00Z'))
    vacation(['2026-12-24'])
    record('2026-12-24', 480, 600)
    const before = available()
    returnVacationDay(db, leitung, 1, anna, '2026-12-24', NOW)
    expect(available()).toBe(before + 0.5)
  })

  it('refuses a day without Urlaub or without closed stamps', () => {
    record('2026-12-07', 480, 600)
    expect(errorCode(() => returnVacationDay(db, leitung, 1, anna, '2026-12-07', NOW))).toBe('vacation_stamp_none')
    vacation(['2026-12-10'])
    expect(errorCode(() => returnVacationDay(db, leitung, 1, anna, '2026-12-10', NOW))).toBe('vacation_stamp_none')
    expect(errorCode(() => acknowledgeVacationStamp(db, leitung, 1, anna, '2026-12-10', NOW))).toBe('vacation_stamp_none')
  })

  it('ignores a given-back day once its Urlaub is removed from the plan', () => {
    vacation(['2026-12-08'])
    record('2026-12-08', 480, 675)
    returnVacationDay(db, leitung, 1, anna, '2026-12-08', NOW)
    applyToCells(db, provider, 1, [{ employeeId: anna, date: '2026-12-08' }], 'replace', { kind: 'code', codeId: codeId(db, 'sick') })
    expect(timeDay('2026-12-08')).toMatchObject({ counted: 468, vacationStamp: null })
    expect(countedVacationDates(db, anna, '2026-12-01', '2026-12-31')).toEqual([])
  })

  it('lists each open day in „Offen für dich“ of Leitung and Träger until handled', () => {
    vacation(['2026-12-08', '2026-12-09'])
    record('2026-12-08', 480, 675)
    record('2026-12-09', 480, 540)
    expect(openVacationStamps(db, leitung, TODAY)).toEqual([
      { employeeId: anna, name: 'Anna', date: '2026-12-08', minutes: 195 },
      { employeeId: anna, name: 'Anna', date: '2026-12-09', minutes: 60 },
    ])
    expect(myOpenItems(db, leitung, TODAY).vacationStamps).toHaveLength(2)
    acknowledgeVacationStamp(db, leitung, 1, anna, '2026-12-08', NOW)
    returnVacationDay(db, provider, 1, anna, '2026-12-09', NOW)
    expect(openVacationStamps(db, leitung, TODAY)).toEqual([])
    expect(myOpenItems(db, leitung, TODAY).vacationStamps).toBeUndefined()
    // Acknowledged: the hint stays with who and when; it can still be given back.
    expect(timeDay('2026-12-08').vacationStamp).toMatchObject({ state: 'acknowledged', by: 'leitung' })
    returnVacationDay(db, leitung, 1, anna, '2026-12-08', NOW)
    expect(timeDay('2026-12-08').vacationStamp?.state).toBe('returned')
  })

  it('shows nothing to a Gruppenleitung, nor a stamp still open', () => {
    const tina = addEmployee(db, 'Tina')
    const groupLead = addUser(db, 'tina', 'group_lead', tina)
    vacation(['2026-12-08'])
    db.insert(vacationStampDays).values({ employeeId: anna, date: '2026-12-01', kind: 'acknowledged', userName: 'x', at: NOW.toISOString() }).run()
    expect(openVacationStamps(db, groupLead, TODAY)).toEqual([])
    db.insert(timeRecords).values({ employeeId: anna, date: '2026-12-08', start: 480, end: null, source: 'admin', createdAt: NOW.toISOString() }).run()
    expect(openVacationStamps(db, leitung, TODAY)).toEqual([])
  })

  it('lets nobody but the Träger handle the own day, and nobody another facility\'s', () => {
    const lena = addEmployee(db, 'Lena')
    const own = refreshPermissions(db, addUser(db, 'lena', 'admin', lena))
    vacation(['2026-12-08'], lena)
    record('2026-12-08', 480, 675, lena)
    expect(openVacationStamps(db, own, TODAY)).toEqual([])
    expect(errorCode(() => returnVacationDay(db, own, 1, lena, '2026-12-08', NOW))).toBe('own_account')
    expect(errorCode(() => acknowledgeVacationStamp(db, own, 1, lena, '2026-12-08', NOW))).toBe('own_account')
    const krippe = addFacility(db, 'Krippe')
    expect(errorCode(() => returnVacationDay(db, leitung, krippe, lena, '2026-12-08', NOW))).toBe('employee_not_found')
    const groupLead = addUser(db, 'tina', 'group_lead', addEmployee(db, 'Tina'))
    expect(errorCode(() => returnVacationDay(db, groupLead, 1, lena, '2026-12-08', NOW))).toBe('forbidden')
    returnVacationDay(db, provider, 1, lena, '2026-12-08', NOW)
    expect(db.select().from(vacationStampDays).where(and(eq(vacationStampDays.employeeId, lena), eq(vacationStampDays.kind, 'returned'))).all())
      .toHaveLength(1)
  })

  it('writes the change log line of a released month', () => {
    vacation(['2026-12-08'])
    releaseMonth(db, leitung, 1, 2026, 12, new Date('2026-11-25T10:00:00Z'))
    record('2026-12-08', 480, 675)
    returnVacationDay(db, leitung, 1, anna, '2026-12-08', NOW)
    expect(db.select({ before: changeLog.before, after: changeLog.after }).from(changeLog).all().at(-1))
      .toEqual({ before: 'Urlaub', after: 'Urlaub (zurückgegeben)' })
  })
})

describe('„Flexible Arbeitszeit“', () => {
  let db: Db
  let leitung: SessionUser
  let provider: SessionUser
  let anna: number
  beforeEach(() => {
    db = createTestDb()
    leitung = addUser(db, 'leitung', 'admin')
    provider = addUser(db, 'traeger', 'provider')
    anna = addEmployee(db, 'Anna', { validFrom: '2026-01-01' })
    setTimeTrackingFrom(db, 1, '2026-12-01')
  })
  const vacation = (date: string) => applyToCells(
    db, provider, 1, [{ employeeId: anna, date }], 'replace', { kind: 'code', codeId: codeId(db, 'vacation') },
  )
  const record = (date: string, start: number, end: number) => createRecord(db, leitung, 1, { employeeId: anna, date, start, end }, NOW)
  const month = () => getTimeMonth(db, 1, anna, 2026, 12, TODAY)
  const timeDay = (date: string) => month().days.find(day => day.date === date)!
  const flexible = (on: boolean) => setStampingOptions(db, 1, anna, { stampVia: 'both', breakMode: 'stamp', flexibleHours: on }, leitung.permissions, leitung.employeeId)

  it('is off by default and only changed by whoever may change the stamping options', () => {
    expect(flexible(false)).toEqual({ flexibleChanged: false })
    expect(flexible(true)).toEqual({ flexibleChanged: true })
    const lena = addEmployee(db, 'Lena')
    const own = refreshPermissions(db, addUser(db, 'lena', 'admin', lena))
    expect(errorCode(() => setStampingOptions(db, 1, lena, { stampVia: 'both', breakMode: 'stamp', flexibleHours: true }, own.permissions, lena)))
      .toBe('own_account')
  })

  it('counts the stamps of a free day on top, in the Zeiterfassung and „Meine Zeit“ alike, without changing the plan', () => {
    vacation('2026-12-08')
    record('2026-12-08', 480, 675)
    expect(timeDay('2026-12-08')).toMatchObject({ counted: 468, extraMinutes: 0 })
    const annaAccount = addUser(db, 'anna', 'group_lead', anna)
    const balanceBefore = getMyTime(db, annaAccount, 2026, 12, NOW).balanceToday
    flexible(true)
    expect(timeDay('2026-12-08')).toMatchObject({ counted: 468 + 195, extraMinutes: 195 })
    // „Meine Zeit“ (the hours account) counts the same.
    expect(getMyTime(db, annaAccount, 2026, 12, NOW).balanceToday - balanceBefore).toBe(195)
    // Still a day stamped on Urlaub: the hint stays, no warning „gestempelt trotz Abwesenheit“.
    expect(timeDay('2026-12-08').vacationStamp?.state).toBe('open')
    expect(timeDay('2026-12-08').warnings.map(warning => warning.type)).not.toContain('record_on_absence')
  })

  it('marks no late arrival or early leave', () => {
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: '2026-12-07' }], 'replace', { kind: 'shift', templateId: templateId(db, 'M') })
    record('2026-12-07', 540, 900)
    expect(timeDay('2026-12-07').lateMinutes).not.toBeNull()
    flexible(true)
    expect(timeDay('2026-12-07')).toMatchObject({ lateMinutes: null, earlyMinutes: null })
    expect(month().marks).toMatchObject({ lateCount: 0, earlyCount: 0 })
  })

  it('names no stamp without duty', () => {
    record('2026-12-07', 480, 600)
    expect(timeDay('2026-12-07').warnings.map(warning => warning.type)).toContain('record_without_plan')
    flexible(true)
    expect(timeDay('2026-12-07').warnings.map(warning => warning.type)).not.toContain('record_without_plan')
  })
})
