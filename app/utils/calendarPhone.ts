import { eventLastDay } from '#shared/domain/calendarEvents'
import { isWeekend, monthDates, weekday } from '#shared/domain/dates'
import { isHolidayIn } from '#shared/domain/holidays'
import { formatTime } from '#shared/domain/time'
import type { CalendarEventDto, CalendarKind, YearCalendarDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { eventListTimeText } from './calendarLanes'
import { formatDayMonth, formatDayShort } from './format'

/**
 * „Mein Kalender“ on phones: the Terminliste first (from today), then the team's leave of this month as a short list;
 * the year grid only on demand. The server already left out what the viewer may not see (others' sick days, Termine
 * not meant for them), so the lists show exactly what the year grid shows.
 */

/** The appointments still to come or running today, by their first day and time (each once, from one or two years). */
export function upcomingEvents(events: readonly CalendarEventDto[], today: string): CalendarEventDto[] {
  const byId = new Map(events.filter(event => eventLastDay(event) >= today).map(event => [event.id, event]))
  return [...byId.values()]
    .sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? -1) - (b.start ?? -1) || a.title.localeCompare(b.title, 'de'))
}

/** A time as short as it stays clear: „19“, „9:30“. */
const hour = (minutes: number) => (minutes % 60 === 0 ? String(minutes / 60) : formatTime(minutes))

/** The day and time of an appointment in the phone list: „Do 10.12.“ and „19–21 Uhr“ (over several days both days). */
export function phoneEventWhen(event: CalendarEventDto): { date: string; time: string } {
  const day = (date: string) => formatDayShort(date, weekday(date))
  if (event.endDate !== null && event.endDate !== event.date) {
    return { date: `${day(event.date)} – ${day(event.endDate)}`, time: eventListTimeText(event) }
  }
  const { start, end } = event
  const time = start !== null && end !== null
    ? `${hour(start)}–${hour(end)} ${de.calendarPhone.oclock}`
    : start !== null
      ? de.calendar.eventFrom(`${hour(start)} ${de.calendarPhone.oclock}`)
      : end !== null ? de.calendar.eventUntil(`${hour(end)} ${de.calendarPhone.oclock}`) : ''
  return { date: day(event.date), time }
}

/** The absences the list names (a Feiertag/Schließtag is nobody's leave; open requests are not in the staff calendar). */
const LISTED = new Set<CalendarKind>(['vacation', 'overtime_off', 'special_leave', 'training', 'sick', 'maternity', 'parental_leave', 'absent'])

export interface TeamLeaveItem { employeeId: number; name: string; kind: CalendarKind; from: string; to: string; text: string }

/**
 * „Urlaub im Team diesen Monat“: per person each run of the same absence in the month („Anna: 28.–30.12.
 * Überstundenfrei“), carried over weekends, holidays and the person's free days; ordered by the first day.
 */
export function teamLeaveList(
  calendar: Pick<YearCalendarDto, 'year' | 'employees' | 'days' | 'freeDays' | 'holidays'>, month: number,
): TeamLeaveItem[] {
  const dates = monthDates(calendar.year, month)
  const items: TeamLeaveItem[] = []
  for (const employee of calendar.employees) {
    const days = calendar.days[employee.id] ?? {}
    const free = new Set(calendar.freeDays[employee.id] ?? [])
    const off = (date: string) => isWeekend(date) || isHolidayIn(date, calendar.holidays) || free.has(date) || days[date] === 'closed'
    let run: TeamLeaveItem | null = null
    let gapIsOff = true
    for (const date of dates) {
      const kind = days[date]
      if (kind && LISTED.has(kind)) {
        if (run && run.kind === kind && gapIsOff) run.to = date
        else {
          if (run) items.push(run)
          run = { employeeId: employee.id, name: employee.name, kind, from: date, to: date, text: '' }
        }
        gapIsOff = true
      }
      else if (!off(date)) gapIsOff = false
    }
    if (run) items.push(run)
  }
  for (const item of items) {
    const span = item.from === item.to ? formatDayMonth(item.from) : `${formatDayMonth(item.from).slice(0, 3)}–${formatDayMonth(item.to)}`
    item.text = `${item.name}: ${span} ${de.calendar.kinds[item.kind]}`
  }
  return items.sort((a, b) => a.from.localeCompare(b.from) || a.name.localeCompare(b.name, 'de'))
}
