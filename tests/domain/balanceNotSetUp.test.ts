import { describe, expect, it } from 'vitest'
import { balanceNotSetUp, type EmploymentInfo } from '../../shared/domain/targets'

const TODAY = '2026-12-04'
const info = (validFrom: string | null, balanceFrom: string | null = null): EmploymentInfo => ({
  hours: validFrom === null ? [] : [{ weeklyMinutes: 39 * 60, validFrom }], leftOn: null, holidays: { state: 'BY' } as EmploymentInfo['holidays'], balanceFrom,
})

describe('balanceNotSetUp („Stundenkonto noch nicht eingerichtet“)', () => {
  it('is not set up while „Stundenkonto ab“ is missing and the hours started before the plan', () => {
    expect(balanceNotSetUp(info('2015-08-01'), '2026-09-01', TODAY)).toBe(true)
  })

  it('is set up with „Stundenkonto ab“, or when the hours started with or after the plan', () => {
    expect(balanceNotSetUp(info('2015-08-01', '2026-09-01'), '2026-09-01', TODAY)).toBe(false)
    expect(balanceNotSetUp(info('2026-09-01'), '2026-09-01', TODAY)).toBe(false)
    expect(balanceNotSetUp(info('2026-11-15'), '2026-09-01', TODAY)).toBe(false)
  })

  it('without any plan yet: not set up for hours started before today, set up for a start from today on', () => {
    expect(balanceNotSetUp(info('2026-11-15'), null, TODAY)).toBe(true)
    expect(balanceNotSetUp(info('2026-12-04'), null, TODAY)).toBe(false)
    expect(balanceNotSetUp(info('2027-01-01'), null, TODAY)).toBe(false)
  })

  it('takes today when the plan only starts later (a new person employed before the first planned month)', () => {
    expect(balanceNotSetUp(info('2026-12-01'), '2027-01-04', TODAY)).toBe(true)
    expect(balanceNotSetUp(info('2026-12-04'), '2027-01-04', TODAY)).toBe(false)
  })

  it('has nothing to count without weekly hours', () => {
    expect(balanceNotSetUp(info(null), null, TODAY)).toBe(false)
  })
})
