import { describe, expect, it } from 'vitest'
import { entryYearLeave } from '../../shared/domain/entryYearLeave'
import { entryYearLeaveText } from '../../app/utils/entryYearLeave'

describe('the line under „Urlaubstage pro Jahr“ in the create form', () => {
  it('names the full months and the yearly value of the pro rata share', () => {
    expect(entryYearLeaveText(entryYearLeave(30, '2026-12-01', 5))).toBe('Für 2026: 3 Tage (1 voller Monat × 30 ÷ 12)')
    expect(entryYearLeaveText(entryYearLeave(30, '2026-03-01', 5))).toBe('Für 2026: 25 Tage (10 volle Monate × 30 ÷ 12)')
    expect(entryYearLeaveText(entryYearLeave(30, '2026-12-15', 5))).toBe('Für 2026: 0 Tage (0 volle Monate × 30 ÷ 12)')
    expect(entryYearLeaveText(entryYearLeave(12, '2026-12-01', 1))).toBe('Für 2026: 1 Tag (1 voller Monat × 12 ÷ 12)')
    expect(entryYearLeaveText(entryYearLeave(29.5, '2026-03-01', 5))).toBe('Für 2026: 25 Tage (10 volle Monate × 29,5 ÷ 12)')
  })
  it('names the statutory minimum when it is more than the pro rata share', () => {
    expect(entryYearLeaveText(entryYearLeave(30, '2026-07-01', 5))).toBe('Für 2026: 20 Tage (gesetzlicher Mindesturlaub; anteilig wären es 15)')
    expect(entryYearLeaveText(entryYearLeave(20, '2026-08-01', 5))).toBe('Für 2026: 8,33 Tage (gesetzlicher Mindesturlaub; anteilig wären es 8)')
  })
  it('says nothing when the entry year has the yearly value', () => {
    expect(entryYearLeaveText(entryYearLeave(30, '2026-01-01', 5))).toBeNull()
    expect(entryYearLeaveText(entryYearLeave(10, '2026-07-01', 5))).toBeNull()
  })
})
