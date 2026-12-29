import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  accessLog, changeLog, entries, longAbsences, parentalLeaves, timeDayCredits, timeRecords, vacationStampDays,
} from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { setEntitlement, setStampingOptions } from '../../server/services/employees'
import { applyToCells } from '../../server/services/entries'
import { getLeaveAccount } from '../../server/services/leave'
import { setLeaveCounting } from '../../server/services/leaveCounting'
import { getMyTime } from '../../server/services/myTime'
import { myOpenItems } from '../../server/services/openItems'
import { getMonthPlan } from '../../server/services/plan'
import { releaseMonth } from '../../server/services/release'
import { createRecord, deleteRecord, getTimeMonth, loadTimeRecords } from '../../server/services/timeTracking'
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
    expect(timeDay('2026-12-08').vacationStamp).toEqual({ minutes: 195, state: 'open', counts: true, cause: null, by: null, at: null })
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
    expect(db.select().from(accessLog).all().some(row => row.detail === 'Urlaubstag 08.12.2026 zurückgegeben')).toBe(true)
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

  it('stops counting a given-back day once its stamps are deleted, and still offers „Rückgabe zurücknehmen“', () => {
    vacation(['2026-12-08'])
    record('2026-12-08', 480, 675)
    const before = available()
    returnVacationDay(db, leitung, 1, anna, '2026-12-08', NOW)
    expect(available()).toBe(before + 1)
    const [stamped] = loadTimeRecords(db, { employeeId: anna, from: '2026-12-08', to: '2026-12-08' })
    deleteRecord(db, leitung, 1, stamped!.id, NOW)
    // As if the Urlaub had been removed: the leave day is used again, the daily target counts again.
    expect(available()).toBe(before)
    expect(countedVacationDates(db, anna, '2026-12-01', '2026-12-31')).toEqual(['2026-12-08'])
    expect(timeDay('2026-12-08')).toMatchObject({ counted: 468, vacationStamp: { state: 'returned', counts: false, cause: 'no_stamps', minutes: 0 } })
    const entry = () => getMonthPlan(db, leitung, 1, 2026, 12, TODAY).entries.find(candidate => candidate.employeeId === anna && candidate.date === '2026-12-08')
    expect(entry()?.leaveReturned).toBeUndefined()
    expect(openVacationStamps(db, leitung, TODAY)).toEqual([])
    // Stamped again: the decision counts again; and it can be taken back without stamps too.
    record('2026-12-08', 480, 600)
    expect(available()).toBe(before + 1)
    expect(entry()?.leaveReturned).toBe(true)
    deleteRecord(db, leitung, 1, loadTimeRecords(db, { employeeId: anna, from: '2026-12-08', to: '2026-12-08' })[0]!.id, NOW)
    undoVacationReturn(db, leitung, 1, anna, '2026-12-08', NOW)
    expect(timeDay('2026-12-08').vacationStamp).toBeNull()
    expect(available()).toBe(before)
  })

  it('refuses a day outside „Zeiterfassung ab“ … yesterday; a return stops counting once the start moves past it', () => {
    vacation(['2026-11-24', '2026-12-08', '2026-12-28'])
    db.insert(timeRecords).values({ employeeId: anna, date: '2026-11-24', start: 480, end: 600, source: 'admin', createdAt: NOW.toISOString() }).run()
    record('2026-12-08', 480, 675)
    record('2026-12-28', 480, 600)
    expect(errorCode(() => returnVacationDay(db, leitung, 1, anna, '2026-11-24', NOW))).toBe('vacation_stamp_out_of_range')
    expect(errorCode(() => returnVacationDay(db, leitung, 1, anna, '2026-12-28', NOW))).toBe('vacation_stamp_out_of_range')
    expect(errorCode(() => acknowledgeVacationStamp(db, leitung, 1, anna, '2026-12-28', NOW))).toBe('vacation_stamp_out_of_range')
    expect(getTimeMonth(db, 1, anna, 2026, 11, TODAY).days.find(day => day.date === '2026-11-24')!.vacationStamp).toBeNull()
    expect(timeDay('2026-12-28').vacationStamp).toBeNull()
    expect(openVacationStamps(db, leitung, TODAY).map(item => item.date)).toEqual(['2026-12-08'])
    const before = available()
    returnVacationDay(db, leitung, 1, anna, '2026-12-08', NOW)
    setTimeTrackingFrom(db, 1, '2026-12-10')
    expect(available()).toBe(before)
    expect(timeDay('2026-12-08').vacationStamp).toMatchObject({ state: 'returned', counts: false, cause: 'out_of_range' })
    undoVacationReturn(db, leitung, 1, anna, '2026-12-08', NOW)
  })

  it('needs kept minutes once old stamps are gone: a kept credit of 0 makes no return count', () => {
    vacation(['2026-12-08'])
    const before = available()
    db.insert(vacationStampDays).values({ employeeId: anna, date: '2026-12-08', kind: 'returned', userName: 'Leitung', at: NOW.toISOString() }).run()
    db.insert(timeDayCredits).values({ employeeId: anna, date: '2026-12-08', minutes: 0 }).run()
    expect(available()).toBe(before)
    expect(countedVacationDates(db, anna, '2026-12-01', '2026-12-31')).toEqual(['2026-12-08'])
    db.update(timeDayCredits).set({ minutes: 120 }).run()
    expect(available()).toBe(before + 1)
    expect(countedVacationDates(db, anna, '2026-12-01', '2026-12-31')).toEqual([])
  })

  it('keeps showing a return that counts after the day stopped being a leave workday', () => {
    vacation(['2026-12-08'])
    record('2026-12-08', 480, 675)
    returnVacationDay(db, leitung, 1, anna, '2026-12-08', NOW)
    // „Längere Abwesenheit: Sonstiges“ entered afterwards: no working day, no target, yet the stamps count.
    db.insert(longAbsences).values({ employeeId: anna, reason: 'other', start: '2026-12-08', end: '2026-12-08', createdAt: 'now', updatedAt: 'now' }).run()
    expect(timeDay('2026-12-08')).toMatchObject({ counted: 195, vacationStamp: { state: 'returned', counts: true } })
    undoVacationReturn(db, leitung, 1, anna, '2026-12-08', NOW)
    expect(timeDay('2026-12-08')).toMatchObject({ counted: 0, vacationStamp: null })
  })

  it('logs „Zur Kenntnis genommen“ once, also when clicked twice', () => {
    vacation(['2026-12-08'])
    record('2026-12-08', 480, 675)
    acknowledgeVacationStamp(db, leitung, 1, anna, '2026-12-08', NOW)
    acknowledgeVacationStamp(db, leitung, 1, anna, '2026-12-08', NOW)
    expect(db.select().from(accessLog).all().filter(row => row.detail?.includes('08.12.2026')).map(row => row.detail))
      .toEqual(['Urlaubstag 08.12.2026 mit Stempelzeit zur Kenntnis genommen'])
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
    expect(timeDay('2026-12-08')).toMatchObject({ counted: 468, extraMinutes: 0, stampsNotCounted: true })
    const annaAccount = addUser(db, 'anna', 'group_lead', anna)
    const balanceBefore = getMyTime(db, annaAccount, 2026, 12, NOW).balanceToday
    flexible(true)
    expect(timeDay('2026-12-08')).toMatchObject({ counted: 468 + 195, extraMinutes: 195, stampsNotCounted: false })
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

  it('keeps „gestempelt trotz Abwesenheit“ on a sick day, and checks the break rule on a stamped free day', () => {
    flexible(true)
    applyToCells(db, provider, 1, [{ employeeId: anna, date: '2026-12-07' }], 'replace', { kind: 'code', codeId: codeId(db, 'sick') })
    record('2026-12-07', 480, 600)
    vacation('2026-12-08')
    record('2026-12-08', 480, 900) // 7 hours without a break
    expect(timeDay('2026-12-07').warnings.map(warning => warning.type)).toContain('record_on_absence')
    expect(timeDay('2026-12-08').warnings.map(warning => warning.type)).toEqual(['break_rule'])
  })

  it('checks the working time law with the time the hours account counts', () => {
    // Home office 8–16 planned, stamped 13–21: 8 hours count for a flexible person, 13 for anybody else.
    db.insert(entries).values({ employeeId: anna, date: '2026-12-09', kind: 'shift', start: 480, end: 960, homeOffice: true, updatedAt: NOW.toISOString() }).run()
    db.insert(timeRecords).values({ employeeId: anna, date: '2026-12-09', start: 780, end: 1260, source: 'admin', createdAt: NOW.toISOString() }).run()
    // Urlaub, stamped 7–19 (12 hours): counts for a flexible person, so it is checked.
    vacation('2026-12-10')
    db.insert(timeRecords).values({ employeeId: anna, date: '2026-12-10', start: 420, end: 1140, source: 'admin', createdAt: NOW.toISOString() }).run()
    const types = (date: string) => timeDay(date).warnings.map(warning => warning.type)
    expect(types('2026-12-09')).toContain('max_hours_recorded')
    expect(types('2026-12-10')).not.toContain('max_hours_recorded')
    flexible(true)
    expect(types('2026-12-09')).not.toContain('max_hours_recorded')
    expect(types('2026-12-10')).toContain('max_hours_recorded')
    expect(timeDay('2026-12-09').counted).toBe(480)
  })

  it('counts a home-office day by the plan while only an open record exists, in the balance and on the page alike', () => {
    flexible(true)
    db.insert(entries).values({ employeeId: anna, date: '2026-12-11', kind: 'code', absenceCodeId: codeId(db, 'office'), homeOffice: true, updatedAt: NOW.toISOString() }).run()
    db.insert(entries).values({ employeeId: anna, date: '2026-12-14', kind: 'shift', start: 480, end: 720, homeOffice: true, updatedAt: NOW.toISOString() }).run()
    for (const date of ['2026-12-11', '2026-12-14']) {
      db.insert(timeRecords).values({ employeeId: anna, date, start: 780, end: null, source: 'admin', createdAt: NOW.toISOString() }).run()
    }
    expect(timeDay('2026-12-11')).toMatchObject({ counted: 468, targetCredit: true })
    expect(timeDay('2026-12-11').fullDay).not.toBeNull()
    expect(timeDay('2026-12-14').counted).toBe(240)
  })

  it('still names a stamp on Langzeitkrank, Kur/Reha, Sonstiges and a full Elternzeit (days without a plan entry)', () => {
    const away = (date: string, reason: 'sick' | 'rehab' | 'other') => db.insert(longAbsences)
      .values({ employeeId: anna, reason, start: date, end: date, createdAt: 'now', updatedAt: 'now' }).run()
    const parental = (date: string, partTimeWeeklyMinutes: number | null) => db.insert(parentalLeaves).values({
      employeeId: anna, childBirthDate: '2026-10-01', start: date, end: date, partTimeWeeklyMinutes,
      partTimeWorkdays: partTimeWeeklyMinutes === null ? null : 31, createdAt: 'now', updatedAt: 'now',
    }).run()
    away('2026-12-07', 'sick')
    away('2026-12-08', 'rehab')
    away('2026-12-09', 'other')
    parental('2026-12-10', null)
    parental('2026-12-11', 1200) // part-time work in the Elternzeit: work, the flexible rule applies
    for (const date of ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']) record(date, 480, 600)
    const absent = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']
    const timePage = (date: string) => timeDay(date).warnings.map(warning => warning.type)
    const plan = (date: string) => getMonthPlan(db, leitung, 1, 2026, 12, TODAY).admin!.warnings
      .filter(warning => 'date' in warning && warning.date === date && 'employeeId' in warning && warning.employeeId === anna)
      .map(warning => warning.type)
    for (const on of [false, true]) {
      flexible(on)
      for (const date of absent) {
        expect(timePage(date), `${date} flexible ${on}`).toContain('record_without_plan')
        expect(plan(date), `${date} flexible ${on}`).toContain('record_without_plan')
      }
      expect(timePage('2026-12-11').includes('record_without_plan')).toBe(!on)
      expect(plan('2026-12-11').includes('record_without_plan')).toBe(!on)
    }
  })

  it('names no stamp without duty', () => {
    record('2026-12-07', 480, 600)
    expect(timeDay('2026-12-07').warnings.map(warning => warning.type)).toContain('record_without_plan')
    flexible(true)
    expect(timeDay('2026-12-07').warnings.map(warning => warning.type)).not.toContain('record_without_plan')
  })
})
