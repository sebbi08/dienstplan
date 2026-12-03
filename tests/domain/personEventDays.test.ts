import { describe, expect, it } from 'vitest'
import { personEventDays, shownEmployeeIds } from '../../shared/domain/calendarEvents'

const event = (id: number, date: string, endDate: string | null, employeeIds: number[], visibility: 'all' | 'employees' = 'employees') =>
  ({ id, date, endDate, visibility, employeeIds, groupIds: [], visibleToAll: false })

describe('personEventDays (markers in the person rows of the year calendar)', () => {
  const dates = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04']

  it('marks each day of a Termin for persons in the row of every person named, within the shown days', () => {
    const multi = event(1, '2026-09-30', '2026-10-02', [5, 6])
    const single = event(2, '2026-10-02', null, [5])
    const rows = personEventDays([multi, single, event(3, '2026-10-03', null, [], 'all')], dates)
    expect([...rows.keys()]).toEqual([5, 6])
    expect([...rows.get(5)!.keys()]).toEqual(['2026-10-01', '2026-10-02'])
    expect(rows.get(5)!.get('2026-10-02')!.map(item => item.id)).toEqual([1, 2])
    expect([...rows.get(6)!.keys()]).toEqual(['2026-10-01', '2026-10-02'])
  })

  it('leaves out Termine outside the shown days', () => {
    expect(personEventDays([event(1, '2026-11-01', null, [5])], dates).size).toBe(0)
  })
})

describe('shownEmployeeIds', () => {
  const off = event(1, '2026-10-01', null, [5, 6])
  it('passes every person to managers and for „Für alle sichtbar“, otherwise only the viewer', () => {
    expect(shownEmployeeIds(off, { seesAll: true, employeeId: null, groupId: null })).toEqual([5, 6])
    expect(shownEmployeeIds({ ...off, visibleToAll: true }, { seesAll: false, employeeId: null, groupId: null })).toEqual([5, 6])
    expect(shownEmployeeIds(off, { seesAll: false, employeeId: 5, groupId: null })).toEqual([5])
    expect(shownEmployeeIds(off, { seesAll: false, employeeId: 7, groupId: null })).toEqual([])
  })
})
