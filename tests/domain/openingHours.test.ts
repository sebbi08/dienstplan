import { describe, expect, it } from 'vitest'
import {
  ALL_WEEKDAYS, WEEKDAY_BITS, careFixedOn, careUntilOn, carePeriodCovers, coverageEndOn, effectiveCareEnd, hoursOn, isEntered,
  ruleAppliesOn, scopeHoursOn, type DayHours, type OpeningHours,
} from '../../shared/domain/openingHours'

const empty: DayHours = { open: null, close: null, closed: false }
const day = (open: number, close: number): DayHours => ({ open, close, closed: false })

function hours(days: DayHours[]): OpeningHours {
  return { days, minAtOpening: 1, minAtClosing: 1 }
}

// 2026-10-05 is a Monday.
const dates = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09']

describe('ruleAppliesOn', () => {
  it('has one bit per weekday and 31 for all', () => {
    expect(WEEKDAY_BITS).toEqual([1, 2, 4, 8, 16])
    expect(ALL_WEEKDAYS).toBe(31)
  })
  it.each(dates.map((date, index) => [date, index] as const))('checks only the set bit on %s', (date, index) => {
    for (let bit = 0; bit < 5; bit++) {
      expect(ruleAppliesOn(WEEKDAY_BITS[bit]!, date)).toBe(bit === index)
    }
    expect(ruleAppliesOn(ALL_WEEKDAYS, date)).toBe(true)
    expect(ruleAppliesOn(0, date)).toBe(false)
  })
  it('never applies on a weekend', () => {
    expect(ruleAppliesOn(ALL_WEEKDAYS, '2026-10-10')).toBe(false)
    expect(ruleAppliesOn(ALL_WEEKDAYS, '2026-10-11')).toBe(false)
  })
})

describe('hoursOn', () => {
  const week = hours([day(420, 990), day(430, 980), empty, { open: null, close: null, closed: true }, day(420, 900)])
  it('returns the entry of the weekday', () => {
    expect(hoursOn(week, '2026-10-05')).toEqual(day(420, 990))
    expect(hoursOn(week, '2026-10-09')).toEqual(day(420, 900))
  })
  it('returns null without hours or on a weekend', () => {
    expect(hoursOn(null, '2026-10-05')).toBeNull()
    expect(hoursOn(week, '2026-10-10')).toBeNull()
    expect(hoursOn(week, '2026-10-11')).toBeNull()
  })
})

describe('isEntered', () => {
  it('needs open and close and not closed', () => {
    expect(isEntered(day(420, 990))).toBe(true)
    expect(isEntered(empty)).toBe(false)
    expect(isEntered({ open: 420, close: null, closed: false })).toBe(false)
    expect(isEntered({ open: null, close: 990, closed: false })).toBe(false)
    expect(isEntered({ open: 420, close: 990, closed: true })).toBe(false)
    expect(isEntered(null)).toBe(false)
  })
})

describe('„Betreuung nur bis“ (care end)', () => {
  // Open 7:00–17:00, care until 16:30 on Monday to Thursday; Friday 7:00–14:00 without; 2026-10-05 is a Monday.
  const care = (open: number, close: number, careUntil: number | null): DayHours => ({ open, close, closed: false, careUntil })
  const facility = (period: Partial<OpeningHours> = {}): OpeningHours => ({
    ...hours([care(420, 1020, 990), care(420, 1020, 990), care(420, 1020, 990), care(420, 1020, 990), day(420, 840)]),
    ...period,
  })

  it('applies on every day without a period and counts the coverage until it', () => {
    expect(careUntilOn(facility(), '2026-10-05')).toBe(990)
    expect(coverageEndOn(facility(), '2026-10-05')).toBe(990)
    expect(careUntilOn(facility(), '2020-01-06')).toBe(990)
  })
  it('falls back to the Schließung on a weekday without a value', () => {
    expect(careUntilOn(facility(), '2026-10-09')).toBeNull()
    expect(coverageEndOn(facility(), '2026-10-09')).toBe(840)
  })
  it('is null on a closed, a not entered day, a weekend and without hours', () => {
    const closedWithCare = hours([{ open: null, close: null, closed: true, careUntil: 990 }, empty, empty, empty, empty])
    expect(careUntilOn(closedWithCare, '2026-10-05')).toBeNull()
    expect(coverageEndOn(closedWithCare, '2026-10-05')).toBeNull()
    expect(coverageEndOn(closedWithCare, '2026-10-06')).toBeNull()
    expect(careUntilOn(facility(), '2026-10-10')).toBeNull()
    expect(careUntilOn(null, '2026-10-05')).toBeNull()
  })
  it('ignores a value not strictly between Öffnung and Schließung', () => {
    expect(careUntilOn(hours([care(420, 1020, 1020)]), '2026-10-05')).toBeNull()
    expect(careUntilOn(hours([care(420, 1020, 420)]), '2026-10-05')).toBeNull()
    expect(coverageEndOn(hours([care(420, 1020, 1080)]), '2026-10-05')).toBe(1020)
  })
  it('applies only inside its period, both ends included', () => {
    const period = facility({ careFrom: '2026-10-06', careTo: '2026-10-08' })
    expect(careUntilOn(period, '2026-10-05')).toBeNull()
    expect(coverageEndOn(period, '2026-10-05')).toBe(1020)
    expect(careUntilOn(period, '2026-10-06')).toBe(990)
    expect(careUntilOn(period, '2026-10-08')).toBe(990)
    expect(careUntilOn(period, '2026-10-12')).toBeNull()
  })
  it('has open-ended periods: no von = since always, no bis = until removed', () => {
    expect(carePeriodCovers({ careFrom: null, careTo: '2026-10-06' }, '2000-01-03')).toBe(true)
    expect(carePeriodCovers({ careTo: '2026-10-06' }, '2026-10-07')).toBe(false)
    expect(carePeriodCovers({ careFrom: '2026-10-06' }, '2099-01-05')).toBe(true)
    expect(carePeriodCovers({ careFrom: '2026-10-06', careTo: null }, '2026-10-05')).toBe(false)
    expect(carePeriodCovers({}, '2026-10-05')).toBe(true)
    expect(careUntilOn(facility({ careTo: '2026-10-05' }), '2026-10-05')).toBe(990)
    expect(careUntilOn(facility({ careTo: '2026-10-05' }), '2026-10-06')).toBeNull()
  })

  describe('a group', () => {
    const own = (period: Partial<OpeningHours> = {}): OpeningHours => ({
      ...hours([care(450, 960, 930), { open: null, close: null, closed: true }, empty, empty, empty]), ...period,
    })
    it('without own times takes the facility\'s care end', () => {
      expect(effectiveCareEnd(facility(), null, '2026-10-05')).toBe(990)
      expect(effectiveCareEnd(facility(), undefined, '2026-10-05')).toBe(990)
      expect(scopeHoursOn(facility(), null, '2026-10-05')).toEqual(facility())
    })
    it('with its own day takes only its own value and period, never the facility\'s', () => {
      expect(effectiveCareEnd(facility(), own(), '2026-10-05')).toBe(930)
      expect(effectiveCareEnd(facility(), own({ careFrom: '2026-11-01' }), '2026-10-05')).toBe(960)
      const ownWithout = hours([day(450, 960), empty, empty, empty, empty])
      expect(effectiveCareEnd(facility(), ownWithout, '2026-10-05')).toBe(960)
    })
    it('on its closed day has no care end, and on a weekday it did not enter falls back to the facility', () => {
      expect(effectiveCareEnd(facility(), own(), '2026-10-06')).toBeNull()
      expect(effectiveCareEnd(facility(), own(), '2026-10-07')).toBe(990)
    })
  })

  it('fixes the care times to one date for the week template editor', () => {
    const inside = careFixedOn(facility({ careFrom: '2026-10-01', careTo: '2026-12-31' }), '2026-10-05')
    expect(inside.careFrom).toBeUndefined()
    expect(careUntilOn(inside, '2020-01-06')).toBe(990)
    const outside = careFixedOn(facility({ careFrom: '2026-11-01' }), '2026-10-05')
    expect(careUntilOn(outside, '2026-11-02')).toBeNull()
    expect(outside.days[0]).toEqual(day(420, 1020))
  })
})
