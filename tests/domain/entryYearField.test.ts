import { describe, expect, it } from 'vitest'
import { entryYearLeave } from '../../shared/domain/entryYearLeave'
import { entryYearDaysToSend, entryYearEditApplies, entryYearFieldShown, entryYearFieldValue } from '../../app/utils/entryYearField'

const december = entryYearLeave(30, '2026-12-01', 5)
const january = entryYearLeave(30, '2026-01-01', 5)

describe('the field „Davon im Eintrittsjahr“ of the create form', () => {
  it('is shown only for a partial entry year', () => {
    expect(entryYearFieldShown(december)).toBe(true)
    expect(entryYearFieldShown(january)).toBe(false)
    expect(entryYearFieldShown(null)).toBe(false)
  })
  it('follows the computed value until it is typed by hand', () => {
    expect(entryYearFieldValue(december, null, '2026-12-01')).toBe(3)
    expect(entryYearFieldValue(entryYearLeave(24, '2026-12-01', 5), null, '2026-12-01')).toBe(2)
    expect(entryYearFieldValue(null, null, '2026-12-01')).toBeNull()
  })
  it('keeps a hand edit when the yearly value changes', () => {
    const edit = { days: 5, entryDay: '2026-12-01' }
    expect(entryYearFieldValue(entryYearLeave(24, '2026-12-01', 5), edit, '2026-12-01')).toBe(5)
    expect(entryYearEditApplies(edit, '2026-12-01')).toBe(true)
  })
  it('drops a hand edit made for another entry day (no stale value after „gültig ab“ or the year changed)', () => {
    const edit = { days: 5, entryDay: '2026-12-01' }
    const march = entryYearLeave(30, '2027-03-01', 5)
    expect(entryYearEditApplies(edit, '2027-03-01')).toBe(false)
    expect(entryYearFieldValue(march, edit, '2027-03-01')).toBe(25)
    expect(entryYearDaysToSend(march, edit, '2027-03-01')).toBe(25)
  })
  it('sends the hand value, the computed one for an emptied or invalid field, and nothing for a full year', () => {
    expect(entryYearDaysToSend(december, null, '2026-12-01')).toBe(3)
    expect(entryYearDaysToSend(december, { days: 5, entryDay: '2026-12-01' }, '2026-12-01')).toBe(5)
    expect(entryYearDaysToSend(december, { days: 32.5, entryDay: '2026-12-01' }, '2026-12-01')).toBe(32.5)
    expect(entryYearDaysToSend(december, { days: '', entryDay: '2026-12-01' }, '2026-12-01')).toBe(3)
    expect(entryYearDaysToSend(december, { days: 101, entryDay: '2026-12-01' }, '2026-12-01')).toBe(3)
    expect(entryYearDaysToSend(january, { days: 5, entryDay: '2026-01-01' }, '2026-01-01')).toBeUndefined()
    expect(entryYearDaysToSend(null, null, '2026-12-01')).toBeUndefined()
  })
})
