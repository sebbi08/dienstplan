import { describe, expect, it } from 'vitest'
import { entryYearLeave } from '../../shared/domain/entryYearLeave'
import { roundTvoedLeave, tvoedLeaveDays } from '../../shared/domain/tvoed'

describe('the TVöD rounding of leave days', () => {
  it('rounds a rest of at least half a day up and drops a smaller one', () => {
    expect(roundTvoedLeave(2.5)).toBe(3)
    expect(roundTvoedLeave(2.49)).toBe(2)
    expect(roundTvoedLeave(25)).toBe(25)
    expect(roundTvoedLeave(8.333333)).toBe(8)
    // The suggestion for a full year rounds the same way (30 × 3 ÷ 5 = 18, 31 × 3 ÷ 5 = 18,6 → 19).
    expect(tvoedLeaveDays(2026, 3)).toBe(18)
    expect(tvoedLeaveDays(2027, 3)).toBe(19)
  })
})

describe('the leave of the entry year from the yearly value', () => {
  it('counts full months from the entry day: 1 December = 1 month, 3 of 30 days', () => {
    expect(entryYearLeave(30, '2026-12-01', 5)).toEqual({ year: 2026, perYear: 30, months: 1, proRata: 3, statutory: 2, days: 3, basis: 'proRata' })
  })
  it('gives nothing without a full month (15 December: neither pro rata nor statutory leave)', () => {
    expect(entryYearLeave(30, '2026-12-15', 5)).toMatchObject({ months: 0, proRata: 0, statutory: 0, days: 0, basis: 'proRata' })
  })
  it('never goes below the statutory minimum (1 July: the waiting period ends in the year, 20 instead of 15)', () => {
    expect(entryYearLeave(30, '2026-07-01', 5)).toEqual({ year: 2026, perYear: 30, months: 6, proRata: 15, statutory: 20, days: 20, basis: 'statutory' })
  })
  it('is the yearly value from 1 January', () => {
    expect(entryYearLeave(30, '2026-01-01', 5)).toEqual({ year: 2026, perYear: 30, months: 12, proRata: 30, statutory: 20, days: 30, basis: 'full' })
  })
  it('takes ten twelfths from 1 March', () => {
    expect(entryYearLeave(30, '2026-03-01', 5)).toMatchObject({ months: 10, proRata: 25, days: 25, basis: 'proRata' })
  })
  it('works for a part-time 4-day week with 24 days a year', () => {
    expect(entryYearLeave(24, '2026-03-01', 4)).toMatchObject({ months: 10, proRata: 20, statutory: 16, days: 20, basis: 'proRata' })
    expect(entryYearLeave(24, '2026-10-01', 4)).toMatchObject({ months: 3, proRata: 6, statutory: 4, days: 6, basis: 'proRata' })
  })
  it('never goes above the yearly value (then there is only the one value)', () => {
    expect(entryYearLeave(10, '2026-07-01', 5)).toMatchObject({ proRata: 5, statutory: 20, days: 10, basis: 'full' })
  })
  it('keeps a statutory fraction as it is (1 August, 20 a year: 8,33, not the rounded 8)', () => {
    expect(entryYearLeave(20, '2026-08-01', 5)).toMatchObject({ months: 5, proRata: 8, statutory: 8.33, days: 8.33, basis: 'statutory' })
  })
  it('counts the additional leave of a severe disability when it is passed', () => {
    expect(entryYearLeave(30, '2026-07-01', 5, true)).toMatchObject({ statutory: 25, days: 25, basis: 'statutory' })
  })
  it('counts months across a short month as the statutory helper does (31 January → 28 February is one month)', () => {
    expect(entryYearLeave(30, '2026-01-31', 5)).toMatchObject({ months: 11, proRata: 28, days: 28 })
  })
})
