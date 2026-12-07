import { describe, expect, it } from 'vitest'
import type { TimeDayDto } from '../../shared/types/api'
import { differenceSum, markedRecords } from '../../app/utils/timeSheet'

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
    date, inBalance: true, usesRecords: true, targetCredit: false, sickLeave: null, recordedMinutes: 480, plannedMinutes: 465, ...more,
  }) as TimeDayDto

  it('adds up the shown differences of the counted days up to the last counted day', () => {
    const days = [
      sheetDay('2026-10-01'), // +15
      sheetDay('2026-10-02', { recordedMinutes: 400 }), // −65
      sheetDay('2026-10-03', { targetCredit: true }), // Urlaub: no difference shown
      sheetDay('2026-10-04', { inBalance: false }), // before „Stundenkonto ab“
      sheetDay('2026-10-05', { usesRecords: false }), // today
      sheetDay('2026-10-06'), // after the last counted day
    ]
    expect(differenceSum(days, '2026-10-05')).toBe(15 - 65)
    expect(differenceSum(days, null)).toBeNull()
  })
})
