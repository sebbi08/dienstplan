import { describe, expect, it } from 'vitest'
import { REQUEST_CLASSES } from '../../app/utils/calendarRequests'
import { decodeLeaveFilter, encodeLeaveFilter, LEAVE_KINDS } from '../../app/utils/leaveYearList'
import { previewLine, requestKindBadge, requestKindHint, requestKindItems } from '../../app/utils/leaveRequestKinds'
import { de } from '../../app/locales/de'

describe('„Mein Urlaub“: what can be requested', () => {
  it('offers Urlaub, Überstundenfrei, Fortbildung and Schule, Urlaub first', () => {
    expect(requestKindItems).toEqual([
      { label: 'Urlaub', value: 'vacation' }, { label: 'Überstundenfrei', value: 'overtime_off' },
      { label: 'Fortbildung', value: 'training' }, { label: 'Schule', value: 'school' },
    ])
  })

  it('shows a badge for every kind but Urlaub, and the hint of ÜF, Fortbildung and Schule', () => {
    expect([requestKindBadge('vacation'), requestKindBadge('overtime_off'), requestKindBadge('training'), requestKindBadge('school')])
      .toEqual([null, 'Überstundenfrei', 'Fortbildung', 'Schule'])
    expect(requestKindHint('vacation')).toBeUndefined()
    expect(requestKindHint('overtime_off')).toBe(de.leaveRequests.kindHint)
    expect(requestKindHint('training')).toBe(de.leaveRequests.dayKindHint)
    expect(requestKindHint('school')).toBe(de.leaveRequests.dayKindHint)
  })

  it('previews Fortbildung and Schule as working days without leave', () => {
    expect(previewLine({ workdays: 3, availableAfter: null, overLimitDates: [] }, 'training')).toBe('3 Arbeitstage, kein Urlaub')
    expect(previewLine({ workdays: 1, availableAfter: null, overLimitDates: [] }, 'school')).toBe('1 Arbeitstag, kein Urlaub')
    expect(previewLine({ workdays: 5, availableAfter: 25, overLimitDates: [] }, 'vacation')).toBe('5 Arbeitstage, danach noch 25 Tage Urlaub')
    expect(previewLine({ workdays: 2, availableAfter: null, overLimitDates: [], minutesTaken: 936 }, 'overtime_off'))
      .toBe('2 Arbeitstage, 15:36 Std. vom Stundenkonto')
  })

  it('offers Fortbildung and Schule in the Art filter of „Alle Anträge und Urlaube“ (also in the print path)', () => {
    expect(LEAVE_KINDS).toEqual(['vacation', 'special_leave', 'overtime_off', 'training', 'school'])
    expect(encodeLeaveFilter({ kind: 'training' })).toBe('alle-training-alle')
    expect(decodeLeaveFilter('alle-school-open')).toEqual({ employeeId: null, kind: 'school', status: 'open' })
    expect(de.leaveYearList.kinds.training).toBe('Fortbildung')
  })

  it('hatches open Fortbildung and Schule requests in the year calendar', () => {
    expect(REQUEST_CLASSES.training).toContain('sky')
    expect(REQUEST_CLASSES.school).toBe(REQUEST_CLASSES.training)
  })
})
