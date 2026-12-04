import { describe, expect, it } from 'vitest'
import type { CalendarEventDto, YearCalendarDto } from '../../shared/types/api'
import { phoneEventWhen, teamLeaveList, upcomingEvents } from '../../app/utils/calendarPhone'
import { calendarEventText } from '../../app/utils/calendarLanes'

function event(id: number, date: string, title: string, start: number | null = null, end: number | null = null, endDate: string | null = null): CalendarEventDto {
  return { id, date, endDate, start, end, title, visibility: 'all', groupIds: [], employeeIds: [], visibleToAll: false }
}

describe('the Terminliste on phones', () => {
  it('starts today: past appointments left out, one still running kept, in the order of their days and times', () => {
    const events = [
      event(1, '2026-12-01', 'Vorbei'),
      event(2, '2026-12-18', 'Weihnachtsfeier', 900, 1020),
      event(3, '2026-12-10', 'Elternabend', 1140, 1260),
      event(4, '2026-12-02', 'Fortbildungstage', 540, 960, '2026-12-04'),
      event(5, '2026-12-10', 'Teamsitzung', 780, 840),
      event(6, '2027-01-14', 'Teamsitzung Krippe', 960, 1080),
    ]
    // The next year's appointments come from a second answer; the same one twice is listed once.
    expect(upcomingEvents([...events, event(6, '2027-01-14', 'Teamsitzung Krippe', 960, 1080)], '2026-12-04').map(item => item.id))
      .toEqual([4, 5, 3, 2, 6])
  })

  it('writes the day and the time short: „Do 10.12.“ „19–21 Uhr“', () => {
    expect(phoneEventWhen(event(1, '2026-12-10', 'Elternabend', 1140, 1260))).toEqual({ date: 'Do 10.12.', time: '19–21 Uhr' })
    expect(phoneEventWhen(event(1, '2026-12-15', 'Kurs', 570, 960))).toEqual({ date: 'Di 15.12.', time: '9:30–16 Uhr' })
    expect(phoneEventWhen(event(1, '2026-12-15', 'Kurs', 540))).toEqual({ date: 'Di 15.12.', time: 'ab 9 Uhr' })
    expect(phoneEventWhen(event(1, '2026-12-15', 'Kurs'))).toEqual({ date: 'Di 15.12.', time: '' })
    expect(phoneEventWhen(event(1, '2026-12-02', 'Tage', 540, 960, '2026-12-04')))
      .toEqual({ date: 'Mi 02.12. – Fr 04.12.', time: 'Beginn 9:00 · Ende 16:00' })
  })
})

describe('„Urlaub im Team diesen Monat“', () => {
  const calendar = {
    year: 2026,
    holidays: { state: 'BY', assumptionDay: false },
    employees: [
      { id: 1, name: 'Anna', groupId: null, color: null },
      { id: 2, name: 'Berta', groupId: null, color: null },
      { id: 3, name: 'Clara', groupId: null, color: null },
    ],
    // Only what the viewer may see: the server sends no one else's sick days.
    days: {
      1: { '2026-12-28': 'overtime_off', '2026-12-29': 'overtime_off', '2026-12-30': 'overtime_off' },
      // Fri and the next Mon: one leave over the weekend; then Fortbildung on another day.
      2: { '2026-12-11': 'vacation', '2026-12-14': 'vacation', '2026-12-16': 'training', '2026-11-30': 'vacation' },
      // A Feiertag is no leave, a day of a part-timer's free day bridges.
      3: { '2026-12-07': 'vacation', '2026-12-09': 'vacation', '2026-12-25': 'closed' },
    },
    freeDays: { 3: ['2026-12-08'] },
  } as unknown as YearCalendarDto

  it('lists each person\'s leave of the month in runs over weekends and free days, in order of the first day', () => {
    expect(teamLeaveList(calendar, 12).map(item => item.text)).toEqual([
      'Clara: 07.–09.12. Urlaub',
      'Berta: 11.–14.12. Urlaub',
      'Berta: 16.12. Fortbildung / Schule',
      'Anna: 28.–30.12. Überstundenfrei',
    ])
  })

  it('is empty in a month without leave', () => {
    expect(teamLeaveList(calendar, 2)).toEqual([])
  })
})

describe('the Termin label in the year grid', () => {
  it('starts with the title, so a cut label still says what it is; only a start reads „ab …“', () => {
    expect(calendarEventText(event(1, '2026-12-10', 'Team', 540))).toBe('10. Team ab 9:00')
    expect(calendarEventText(event(1, '2026-12-10', 'Elternabend', 1140, 1260))).toBe('10. Elternabend 19:00–21:00')
    expect(calendarEventText(event(1, '2026-01-07', 'Elternabend'))).toBe('7. Elternabend')
    expect(calendarEventText(event(1, '2026-03-10', 'Fortbildungstage', 540, 960, '2026-03-12'))).toBe('10.–12.3. Fortbildungstage')
  })
})
