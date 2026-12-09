import { describe, expect, it } from 'vitest'
import type { TimeDayDto } from '../../shared/types/api'
import { differenceSum, markedRecords, shownDifference, todayDifference } from '../../app/utils/timeSheet'
import { de } from '../../app/locales/de'

const day = (records: { id: number; start: number; end: number | null }[], lateMinutes: number | null, earlyMinutes: number | null) =>
  ({ records, lateMinutes, earlyMinutes })

describe('the records whose times carry the late / early mark', () => {
  it('takes the earliest arrival and the latest departure, whatever the order of the list', () => {
    const records = [{ id: 1, start: 840, end: 1000 }, { id: 2, start: 480, end: 600 }, { id: 3, start: 620, end: 700 }]
    expect(markedRecords(day(records, 15, 20))).toEqual({ lateId: 2, earlyId: 1 })
  })

  it('marks nothing without marks or records', () => {
    expect(markedRecords(day([{ id: 1, start: 480, end: 600 }], null, null))).toEqual({ lateId: null, earlyId: null })
    expect(markedRecords(day([], 10, 10))).toEqual({ lateId: null, earlyId: null })
  })
})

describe('the sum of the column „Differenz“ for the box „Übersicht“', () => {
  const sheetDay = (date: string, more: Partial<TimeDayDto> = {}) => ({
    date, inBalance: true, usesRecords: true, targetCredit: false, sickLeave: null, recordedMinutes: 480, plannedMinutes: 465,
    todayRecorded: null, ...more,
  }) as TimeDayDto

  it('adds up exactly what the column shows, also before „Stundenkonto ab“', () => {
    const days = [
      sheetDay('2026-10-01'), // +15
      sheetDay('2026-10-02', { recordedMinutes: 400 }), // −65
      sheetDay('2026-10-03', { targetCredit: true }), // Urlaub: no difference shown
      sheetDay('2026-10-04', { inBalance: false, recordedMinutes: 475 }), // before „Stundenkonto ab“: still shown, +10
      sheetDay('2026-10-05', { usesRecords: false }), // today: nothing shown
    ]
    expect(differenceSum(days)).toBe(15 - 65 + 10)
  })

  it('shows today’s difference once nothing is open, but leaves it out of the sum (the month tile ends yesterday)', () => {
    const today = (todayRecorded: TimeDayDto['todayRecorded'], more: Partial<TimeDayDto> = {}) =>
      sheetDay('2026-10-05', { usesRecords: false, recordedMinutes: 0, todayRecorded, ...more })
    expect(shownDifference(today({ minutes: 500, open: false }))).toBe(35)
    expect(shownDifference(today({ minutes: 500, open: true }))).toBeNull()
    expect(shownDifference(today(null))).toBeNull()
    expect(shownDifference(today({ minutes: 500, open: false }, { targetCredit: true }))).toBeNull()
    expect(todayDifference(sheetDay('2026-10-01', { todayRecorded: null }))).toBeNull()
    expect(shownDifference(sheetDay('2026-10-01'))).toBe(15)
    expect(differenceSum([sheetDay('2026-10-01'), today({ minutes: 500, open: false })])).toBe(15)
  })

  it('words „Heute gearbeitet“, „läuft noch“ and „mit heute“; the hint under the tiles stays within 300 characters', () => {
    expect(de.time.todayWorked('5:30', false)).toBe('Heute gearbeitet: 5:30 h')
    expect(de.time.todayWorked('5:30', true)).toBe('Heute gearbeitet bisher: 5:30 h')
    expect(de.time.stillRunning).toBe('läuft noch')
    expect(de.time.summary.withToday('+1:15')).toBe('mit heute: +1:15 h')
    const withToday = de.time.summary.hint(true, true, true, true)
    expect(withToday).toContain('„mit heute“')
    expect(withToday).not.toContain('noch nicht fertig gestempelt')
    for (const flags of [[true, true, true, true], [true, true, true, false], [false, false, true, true]] as const) {
      expect(de.time.summary.hint(...flags).length).toBeLessThanOrEqual(300)
    }
  })

  it('is null while the column shows nothing (before „Zeiterfassung ab“, absences only)', () => {
    expect(differenceSum([sheetDay('2026-10-01', { usesRecords: false }), sheetDay('2026-10-02', { targetCredit: true })])).toBeNull()
    expect(differenceSum([])).toBeNull()
  })
})
