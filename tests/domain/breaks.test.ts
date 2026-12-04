import { describe, expect, it } from 'vitest'
import { dayCredit } from '../../shared/domain/balance'
import { breakConflict, secondBreakOf } from '../../shared/domain/breaks'
import { buildDayOverview } from '../../shared/domain/dayOverview'
import { describeEntry } from '../../shared/domain/describe'
import type { DomainEntry } from '../../shared/domain/types'
import { code, F2, M, shift } from '../helpers/entries'

const date = '2026-10-06'
const extraBreak = (start: number, end: number): DomainEntry => shift(1, date, start, end, null, null, { kind: 'break', countsAsStaff: false })

describe('additional breaks', () => {
  it('are subtracted from the worked time', () => {
    expect(dayCredit([shift(1, date, ...M), extraBreak(900, 915)], 468)).toBe(465 - 15)
  })
  it('do not change a day credited with the daily target', () => {
    expect(dayCredit([code(1, date, 'sick', 'daily_target'), extraBreak(900, 915)], 468)).toBe(468)
  })
  it('show as break in the day overview and are not counted as present', () => {
    const overview = buildDayOverview([{ employeeId: 1, entries: [shift(1, date, ...M), extraBreak(900, 915)] }], false)
    const slot = (900 - 420) / 15
    expect(overview.rows[0]!.states[slot]).toBe('break')
    expect(overview.present[slot]).toBe(0)
    expect(overview.rows[0]!.states[slot + 1]).toBe('work')
  })
  it('are described in brackets', () => {
    expect(describeEntry({ kind: 'break', start: 900, end: 915 }, null, null)).toBe('[15:00–15:15]')
  })
})

describe('breakConflict', () => {
  const day = [shift(1, date, ...F2)] // 7:30–15:45, break 11:40–12:10

  it('accepts a break inside working time that overlaps no other break', () => {
    expect(breakConflict(day, 900, 915)).toBeNull()
  })
  it('rejects a break outside every working entry', () => {
    expect(breakConflict(day, 940, 960)).toBe('break_outside_work')
    expect(breakConflict([code(1, date, 'sick', 'daily_target')], 600, 615)).toBe('break_outside_work')
  })
  it('rejects a break overlapping the entry break or another additional break', () => {
    expect(breakConflict(day, 720, 740)).toBe('break_overlap')
    expect(breakConflict([...day, extraBreak(900, 915)], 910, 925)).toBe('break_overlap')
  })
  it('ignores the old break of the entry whose break is being changed', () => {
    expect(breakConflict(day, 710, 740, { ignoreBreakOf: day[0] })).toBeNull()
    expect(breakConflict([...day, extraBreak(900, 915)], 900, 930, { ignoreBreakOf: day[0] })).toBe('break_overlap')
  })
})

describe('secondBreakOf (the „2. Pause“ of the entry dialog)', () => {
  const duty = shift(1, date, 585, 1140, 630, 645)
  it('is the first separate break of the day inside the duty', () => {
    const later = extraBreak(900, 915)
    const first = extraBreak(735, 780)
    expect(secondBreakOf([duty, later, first], duty)).toBe(first)
  })
  it('ignores breaks outside the duty and is null without one', () => {
    const morning = shift(1, date, 360, 540)
    const early = extraBreak(420, 435)
    expect(secondBreakOf([morning, early, duty], duty)).toBeNull()
    expect(secondBreakOf([duty], duty)).toBeNull()
  })
  it('is null for a break itself and for an entry without times', () => {
    const pause = extraBreak(735, 780)
    expect(secondBreakOf([duty, pause], pause)).toBeNull()
    expect(secondBreakOf([duty, pause], { ...duty, start: null, end: null })).toBeNull()
  })
})
