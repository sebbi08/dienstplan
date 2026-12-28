import { describe, expect, it } from 'vitest'
import {
  computeDay, countedEntries, flexibleExtra, isWholeHomeOfficeDay, stampedWholeHomeOffice, stampsCountOnTop, withoutVacation,
  type ActualTime,
} from '../../shared/domain/balance'
import { BW_RULES } from '../../shared/domain/holidays'
import { creditedDayMinutes, stampedDayEntries, workedDayEntries } from '../../shared/domain/stamping'
import type { EmploymentInfo } from '../../shared/domain/targets'
import { timeWarnings } from '../../shared/domain/warnings'
import { code, M, shift } from '../helpers/entries'

/**
 * „Flexible Arbeitszeit“ (Leitung, Büro, Homeoffice) and „Urlaubstag zurückgeben“: the one computation in computeDay
 * that the hours account, the Zeiterfassung, „Meine Zeit“ and the printed Stundenzettel all use.
 */
const info: EmploymentInfo = { hours: [{ weeklyMinutes: 2340, validFrom: '2026-01-01' }], leftOn: null, holidays: BW_RULES }
const tue = '2026-10-06'
const actual = (minutes: Record<string, number>, extra: Partial<ActualTime> = {}): ActualTime =>
  ({ from: '2026-10-01', today: '2026-10-08', minutesByDate: new Map(Object.entries(minutes)), ...extra })
const flexible = (minutes: Record<string, number>) => actual(minutes, { flexible: true })
const wholeHomeOffice = { ...code(1, tue, 'office', 'timed'), homeOffice: true }

describe('free days with „Flexible Arbeitszeit“', () => {
  it('adds the stamped time on top of the daily target of Urlaub, Überstundenfrei, Schließtag and Feiertag', () => {
    for (const key of ['vacation', 'closure_day', 'holiday'] as const) {
      expect(computeDay(info, tue, [code(1, tue, key, 'daily_target')], flexible({ [tue]: 195 })).credit, key).toBe(468 + 195)
    }
    expect(computeDay(info, tue, [code(1, tue, 'overtime_off', 'daily_target')], flexible({ [tue]: 60 })).credit).toBe(468 + 60)
  })
  it('keeps the daily target only for everybody else', () => {
    expect(computeDay(info, tue, [code(1, tue, 'vacation', 'daily_target')], actual({ [tue]: 195 })).credit).toBe(468)
  })
  it('adds nothing on Krank, Kind krank, Mutterschutz, Beschäftigungsverbot or Sonderurlaub', () => {
    for (const key of ['sick', 'child_sick', 'maternity', 'employment_ban', 'special_leave'] as const) {
      expect(computeDay(info, tue, [code(1, tue, key, 'daily_target')], flexible({ [tue]: 195 })).credit, key).toBe(468)
    }
  })
  it('adds nothing when a free day stands beside a sick day', () => {
    const entries = [code(1, tue, 'vacation', 'daily_target'), code(1, tue, 'sick', 'daily_target')]
    expect(computeDay(info, tue, entries, flexible({ [tue]: 195 })).credit).toBe(468)
  })
  it('counts only days of the records: not today, not before „Zeiterfassung ab“', () => {
    const vacation = (date: string) => [code(1, date, 'vacation', 'daily_target')]
    expect(computeDay(info, '2026-10-08', vacation('2026-10-08'), flexible({ '2026-10-08': 120 })).credit).toBe(468) // today
    expect(computeDay(info, '2026-09-29', vacation('2026-09-29'), flexible({ '2026-09-29': 120 })).credit).toBe(468) // before
  })
  it('names the extra minutes for the line „zusätzlich gearbeitet“', () => {
    const entries = [code(1, tue, 'vacation', 'daily_target')]
    expect(flexibleExtra(entries, tue, flexible({ [tue]: 195 }))).toBe(195)
    expect(flexibleExtra(entries, tue, actual({ [tue]: 195 }))).toBe(0)
    expect(flexibleExtra([code(1, tue, 'sick', 'daily_target')], tue, flexible({ [tue]: 195 }))).toBe(0)
    expect(flexibleExtra([shift(1, tue, ...M)], tue, flexible({ [tue]: 500 }))).toBe(0) // a working day: no extra
  })
  it('counts the stamps of a weekend and a day without duty as for everybody', () => {
    expect(computeDay(info, '2026-10-04', [], flexible({ '2026-10-04': 240 })).delta).toBe(240)
    expect(computeDay(info, tue, [], flexible({ [tue]: 240 })).credit).toBe(240)
  })
  it('tells the free codes from the others', () => {
    expect(stampsCountOnTop([code(1, tue, 'vacation', 'daily_target')])).toBe(true)
    expect(stampsCountOnTop([code(1, tue, 'sick', 'daily_target')])).toBe(false)
    expect(stampsCountOnTop([shift(1, tue, ...M)])).toBe(false)
  })
})

describe('home office with „Flexible Arbeitszeit“', () => {
  it('counts the stamps instead of a whole home-office day once stamped', () => {
    expect(isWholeHomeOfficeDay([wholeHomeOffice])).toBe(true)
    expect(computeDay(info, tue, [wholeHomeOffice], flexible({ [tue]: 300 })).credit).toBe(300)
    expect(computeDay(info, tue, [wholeHomeOffice], flexible({})).credit).toBe(468) // not stamped: the plan
    expect(computeDay(info, tue, [wholeHomeOffice], actual({ [tue]: 300 })).credit).toBe(468) // everybody else: the plan
  })
  it('drops the home office of the plan from a stamped day, keeps it without stamps', () => {
    const timed = shift(1, tue, ...M, { homeOffice: true })
    const doctor = code(1, tue, 'doctor', 'timed', 600, 660)
    const record = { start: 480, end: 600 }
    expect(stampedDayEntries([timed, doctor], [record], true)).toEqual([doctor])
    expect(stampedDayEntries([timed, doctor], [], true)).toEqual([timed, doctor])
    expect(stampedDayEntries([timed, doctor], [record], false)).toEqual([timed, doctor])
    // An open record alone counts nothing: the plan's home office stays (one rule for display and hours account).
    expect(stampedDayEntries([timed, doctor], [{ start: 480, end: null }], true)).toEqual([timed, doctor])
  })
  it('credits one value for the hours account, the plan and the kept day credits', () => {
    const timed = shift(1, tue, 480, 720, null, null, { homeOffice: true })
    const record = { start: 780, end: 1020 }
    expect(creditedDayMinutes([record], [timed], 'stamp', true)).toBe(240) // the stamps only
    expect(creditedDayMinutes([record], [timed], 'stamp', false)).toBe(480) // home office + stamps
  })
  it('counts a whole home-office day by its stamps only with minutes from closed records', () => {
    expect(stampedWholeHomeOffice([wholeHomeOffice], tue, flexible({ [tue]: 300 }))).toBe(true)
    expect(stampedWholeHomeOffice([wholeHomeOffice], tue, flexible({ [tue]: 0 }))).toBe(false)
    expect(stampedWholeHomeOffice([wholeHomeOffice], tue, actual({ [tue]: 300 }))).toBe(false)
  })
})

describe('Urlaubstag zurückgeben', () => {
  it('counts the day without its Urlaub: the stamped time only', () => {
    const entries = [code(1, tue, 'vacation', 'daily_target')]
    const returned = actual({ [tue]: 195 }, { returnedLeave: new Set([tue]) })
    expect(computeDay(info, tue, entries, returned).credit).toBe(195)
    expect(countedEntries(entries, tue, returned)).toEqual([])
    expect(countedEntries(entries, '2026-10-07', returned)).toEqual(entries)
    // „Flexible Arbeitszeit“ adds nothing on top any more: the day is no free day.
    expect(computeDay(info, tue, entries, { ...returned, flexible: true }).credit).toBe(195)
  })
  it('keeps every other entry of the day', () => {
    const other = code(1, tue, 'doctor', 'timed', 600, 660)
    expect(withoutVacation([code(1, tue, 'vacation', 'daily_target'), other])).toEqual([other])
  })
})

describe('hints with stamps away from the plan', () => {
  const record = { start: 480, end: 675 }
  const vacation = code(1, tue, 'vacation', 'daily_target')
  const sick = code(1, tue, 'sick', 'daily_target')
  const types = (list: { type: string }[]) => list.map(warning => warning.type)
  it('names no stamp on a flexible person\'s free day and no stamp without duty', () => {
    expect(types(timeWarnings(tue, 1, workedDayEntries([vacation], [record], false), [record]))).toEqual(['record_on_absence'])
    expect(timeWarnings(tue, 1, workedDayEntries([vacation], [record], true), [record], 'stamp', true)).toEqual([])
    expect(types(timeWarnings(tue, 1, [], [record]))).toEqual(['record_without_plan'])
    expect(timeWarnings(tue, 1, [], [record], 'stamp', true)).toEqual([])
  })
  it('keeps „gestempelt trotz Abwesenheit“ on Krank and the other absences, also for a flexible person', () => {
    for (const key of ['sick', 'child_sick', 'maternity', 'employment_ban', 'special_leave'] as const) {
      const absence = code(1, tue, key, 'daily_target')
      expect(types(timeWarnings(tue, 1, workedDayEntries([absence], [record], true), [record], 'stamp', true)), key).toEqual(['record_on_absence'])
    }
    expect(types(timeWarnings(tue, 1, workedDayEntries([vacation, sick], [record], true), [record], 'stamp', true))).toEqual(['record_on_absence'])
  })
  it('checks the break rule on a flexible person\'s stamped free day, as its time counts', () => {
    const long = { start: 480, end: 900 } // 7 hours without a break
    expect(types(timeWarnings(tue, 1, workedDayEntries([vacation], [long], true), [long], 'stamp', true))).toEqual(['break_rule'])
    expect(types(timeWarnings(tue, 1, workedDayEntries([vacation], [long], false), [long], 'stamp', false))).toEqual(['record_on_absence'])
  })
  it('still names a record left open', () => {
    const open = [{ start: 480, end: null }]
    expect(types(timeWarnings(tue, 1, workedDayEntries([vacation], open, true), open, 'stamp', true))).toEqual(['open_record'])
  })
})
