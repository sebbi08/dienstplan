import { describe, expect, it } from 'vitest'
import type { LeaveRequestDto } from '../../shared/types/api'
import { carryForecastLabel, leaveShortLine, openLeaveDays } from '../../app/utils/leaveSummary'

const request = (patch: Partial<LeaveRequestDto>): LeaveRequestDto => ({
  id: 1, employeeId: 1, name: 'Anna', startDate: '2027-01-18', endDate: '2027-01-22', note: '', status: 'open', kind: 'vacation',
  createdAt: '', decidedAt: null, decidedBy: null, decisionNote: '', workdays: 5, overLimitDates: [], ...patch,
})

describe('„Mein Urlaub“ short line', () => {
  it('reads „Noch frei: 32 Tage (davon 32 aus 2026, bis 31.03.2027 nehmen) · beantragt: 5 Tage“', () => {
    expect(leaveShortLine({ available: 32, remaining: { year: 2026, days: 32, forfeitDate: '2027-03-31' }, requested: 5 }))
      .toBe('Noch frei: 32 Tage (davon 32 aus 2026, bis 31.03.2027 nehmen) · beantragt: 5 Tage')
  })

  it('leaves out what is not there, with half and single days', () => {
    expect(leaveShortLine({ available: 12.5, remaining: null, requested: 0 })).toBe('Noch frei: 12,5 Tage')
    expect(leaveShortLine({ available: 1, remaining: null, requested: 1 })).toBe('Noch frei: 1 Tag · beantragt: 1 Tag')
  })

  it('counts only open Urlaub requests as „beantragt“ (not decided ones, not Überstundenfrei)', () => {
    expect(openLeaveDays([
      request({ workdays: 5 }),
      request({ id: 2, workdays: 2.5 }),
      request({ id: 3, status: 'approved', workdays: 3 }),
      request({ id: 4, status: 'withdrawn', workdays: 3 }),
      request({ id: 5, kind: 'overtime_off', workdays: 2 }),
    ])).toBe(7.5)
    expect(openLeaveDays(undefined)).toBe(0)
  })

  it('marks the coming year\'s carry-over as a forecast with its forfeiture day', () => {
    expect(carryForecastLabel('2027-03-31')).toBe('voraussichtlich, verfällt am 31.03.')
  })
})
