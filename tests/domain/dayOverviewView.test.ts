import { describe, expect, it } from 'vitest'
import { buildDayOverview } from '../../shared/domain/dayOverview'
import { monthDayStep, overviewTick, usedLegend } from '../../app/utils/dayOverviewView'
import { code, M, shift, special } from '../helpers/entries'

const date = '2026-12-04'

describe('the Tagesübersicht', () => {
  it('reaches over the whole day: from the earliest start to the latest end (at least 7:00–17:00)', () => {
    const overview = buildDayOverview([
      { employeeId: 1, entries: [special(1, date, 390, 1140)] },
      { employeeId: 2, entries: [shift(2, date, ...M)] },
    ], false)
    expect(overview.slotStarts[0]).toBe(360)
    expect(overview.slotStarts.at(-1)).toBe(1140 - 15)
  })

  it('explains only the colours that occur that day, in the legend\'s order', () => {
    const overview = buildDayOverview([
      { employeeId: 1, entries: [shift(1, date, 525, 1020, 730, 760)] },
      { employeeId: 2, entries: [code(2, date, 'vacation', 'daily_target')] },
    ], false)
    expect(usedLegend(overview)).toEqual(['work', 'break', 'absent'])
    expect(usedLegend(buildDayOverview([], false))).toEqual([])
  })

  it('labels the full hours: „7:00“, narrow only the hour („7“), nothing between', () => {
    expect(overviewTick(420, false)).toBe('7:00')
    expect(overviewTick(1020, true)).toBe('17')
    expect(overviewTick(435, false)).toBe('')
    expect(overviewTick(435, true)).toBe('')
  })

  it('goes to the day before or after within the month (‹ › on phones), not beyond it', () => {
    const dates = ['2026-12-01', '2026-12-02', '2026-12-03']
    expect(monthDayStep(dates, '2026-12-02', 1)).toBe('2026-12-03')
    expect(monthDayStep(dates, '2026-12-02', -1)).toBe('2026-12-01')
    expect(monthDayStep(dates, '2026-12-03', 1)).toBeNull()
    expect(monthDayStep(dates, '2026-12-01', -1)).toBeNull()
  })
})
