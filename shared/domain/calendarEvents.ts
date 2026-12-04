import { daysBetween, parseIsoDate } from './dates'
import type { IsoDate } from './types'

/**
 * The facility's own appointments (Jahreskalender → „Termine“, Dienstplan → Info 1): one appointment shows in both
 * places, on every day from `date` to `endDate` (null = one day).
 *
 * „Wer sieht den Termin?“ (required): `all` – every employee of the facility, the tablet and the printouts; `groups` –
 * the employees whose home group is one of the chosen groups; `employees` – the chosen employees; `leaders` – nobody but
 * the Leitung and the Träger. Leitung, Träger and whoever manages the calendar (calendar.edit) always see every
 * appointment of their facility (eventAudienceOf, server/services/calendar.ts); everyone else only what is meant for
 * them, filtered on the server. „Für alle sichtbar“ (`visibleToAll`, only with `employees`) shows such an appointment
 * to everybody like one for „Alle“ (shownToAll); it still belongs to the chosen employees only.
 */
export const EVENT_VISIBILITIES = ['all', 'groups', 'employees', 'leaders'] as const
export type EventVisibility = typeof EVENT_VISIBILITIES[number]

/** The longest appointment in days (first and last day included). */
export const MAX_EVENT_DAYS = 366

/** Who looks at the appointments: everything (managers) or as the employee in their home group (null = none). */
export interface EventAudience {
  seesAll: boolean
  employeeId: number | null
  groupId: number | null
  /** The facility's tablet: an appointment with „Auch am Tablet“ off is not for it. */
  tablet?: boolean
}

/** An account without an employee, and the printouts: only „Alle“ and „Für alle sichtbar“. */
export const PUBLIC_AUDIENCE: EventAudience = { seesAll: false, employeeId: null, groupId: null }

/** The facility's tablet (also unlocked: it reads the plan as the tablet): like PUBLIC_AUDIENCE, without „Auch am Tablet“ off. */
export const TABLET_AUDIENCE: EventAudience = { ...PUBLIC_AUDIENCE, tablet: true }

/** Whether the viewer sees every appointment of the facility: Träger, Leitung and whoever manages the calendar. */
export const seesAllEvents = (role: string, canEditCalendar: boolean): boolean =>
  role === 'provider' || role === 'admin' || canEditCalendar

/**
 * The printouts (plan, year calendar) get hung up: they show only appointments for „Alle“ (and „Für alle sichtbar“), for
 * every viewer. The print pages ask with `?print=1`; a viewer who sees all may add `&internal=1` („Interne Termine mitdrucken“) to print every
 * appointment, marked in the heading. The server honours both (eventAudienceForPrint).
 */
export const PRINT_QUERY = 'print'
export const INTERNAL_QUERY = 'internal'

interface EventSpan { date: IsoDate; endDate: IsoDate | null }

/** The last day of the appointment (the first for a one-day appointment). */
export const eventLastDay = (event: EventSpan): IsoDate => event.endDate ?? event.date

/**
 * Whether the viewer may change or delete the appointment: a Pflichttermin only whoever may enter Pflichttermine
 * (`mayRecord`: employees.edit), any other appointment whoever manages the calendar. The server refuses the rest (403),
 * the dialog and the Terminliste offer nothing.
 */
export const mayChangeEvent = (isRequirement: boolean, mayRecord: boolean): boolean => !isRequirement || mayRecord

/**
 * The Schließzeit a Termin belongs to („Ist ein Pflichttermin“, server/services/closureRequirement.ts), or null. Only
 * while it is still the Pflichttermin the closure page shows: one whose kind was deleted (the kind's deletion also
 * clears the link) or whose participants are all gone (its lists emptied: „Nur Leitung und Träger“) counts as an
 * ordinary Termin – changed in the calendar, no longer moved or deleted with the closure.
 */
export function closureLinkOf(event: { closureId: number | null; requirementTypeId: number | null; visibility: EventVisibility }): number | null {
  return event.requirementTypeId !== null && event.visibility !== 'leaders' ? event.closureId : null
}

/** Whether the appointment is on that day. */
export const eventCovers = (event: EventSpan, date: IsoDate): boolean => event.date <= date && date <= eventLastDay(event)

/** Whether the appointment touches the range from–to (both included). */
export const eventOverlaps = (event: EventSpan, from: IsoDate, to: IsoDate): boolean => event.date <= to && eventLastDay(event) >= from

/** Number of days of the appointment (1 for one day). */
export const eventDayCount = (event: EventSpan): number => daysBetween(event.date, eventLastDay(event)) + 1

/** Who an appointment is for and who sees it (the fields eventVisibleTo decides by). */
export interface EventAudienceFields {
  visibility: EventVisibility
  groupIds: readonly number[]
  employeeIds: readonly number[]
  /** „Für alle sichtbar“: counts only with 'employees' (see shownToAll). */
  visibleToAll: boolean
  /**
   * „Auch am Tablet“ (default on; a row without it counts as on): off hides an appointment the tablet would see (shownToAll)
   * from the tablet alone – everyone else, the printouts included, still sees it.
   */
  onTablet?: boolean
}

/**
 * „Für alle sichtbar“ (only offered with „Bestimmte Personen“, also on a Pflichttermin): everybody of the facility – the
 * tablet and the printouts included – sees the appointment exactly like one for „Alle“; it still belongs to the chosen
 * people (their rows in the year calendar, a Pflichttermin's participants). On any other choice the flag counts for
 * nothing (the server stores it false), so an appointment never shows to more people than chosen.
 */
export const shownToAll = (event: Pick<EventAudienceFields, 'visibility' | 'visibleToAll'>): boolean =>
  event.visibility === 'all' || (event.visibility === 'employees' && event.visibleToAll)

/**
 * Whether the appointment is meant for this audience (a list left empty shows to nobody but the managers). The one
 * rule for every place that shows appointments: year calendar, Terminliste, plan, Mein Dienstplan, Mein Kalender, the
 * tablet and the printouts (server/services/calendar.ts loadCalendarEvents).
 */
export function eventVisibleTo(event: EventAudienceFields, audience: EventAudience): boolean {
  if (audience.seesAll) return true
  if (shownToAll(event)) return !audience.tablet || event.onTablet !== false
  switch (event.visibility) {
    case 'groups': return audience.groupId !== null && event.groupIds.includes(audience.groupId)
    case 'employees': return audience.employeeId !== null && event.employeeIds.includes(audience.employeeId)
    default: return false
  }
}

/**
 * The chosen people of an appointment the viewer sees, for the markers in their rows of the year calendar: everybody
 * for an audience that sees all and for „Für alle sichtbar“; otherwise only the viewer themselves (whom else it is for
 * is none of their business). Groups are never passed on to such a viewer.
 */
export function shownEmployeeIds(event: EventAudienceFields, audience: EventAudience): number[] {
  if (audience.seesAll || shownToAll(event)) return [...event.employeeIds]
  return audience.employeeId !== null && event.employeeIds.includes(audience.employeeId) ? [audience.employeeId] : []
}

/**
 * Per person and day of `dates`: the appointments for „Bestimmte Personen“ that name that person (the yellow markers in
 * the person's row of the year calendar). Only what the viewer got from the server: it sends just the people the viewer
 * may know of (shownEmployeeIds).
 */
export function personEventDays<E extends { date: IsoDate; endDate: IsoDate | null; visibility: EventVisibility; employeeIds: readonly number[] }>(
  events: readonly E[], dates: readonly IsoDate[],
): Map<number, Map<IsoDate, E[]>> {
  const result = new Map<number, Map<IsoDate, E[]>>()
  for (const event of events) {
    if (event.visibility !== 'employees') continue
    const days = dates.filter(date => eventCovers(event, date))
    for (const employeeId of event.employeeIds) {
      const row = result.get(employeeId) ?? new Map<IsoDate, E[]>()
      for (const date of days) row.set(date, [...(row.get(date) ?? []), event])
      if (row.size) result.set(employeeId, row)
    }
  }
  return result
}

/** „10.–12.3.“, „30.3.–2.4.“, „30.12.2026–2.1.2027“; one day: „14.10.“. */
export function eventRangeText(event: EventSpan): string {
  const first = parseIsoDate(event.date)
  if (event.endDate === null || event.endDate === event.date) return `${first.day}.${first.month}.`
  const last = parseIsoDate(event.endDate)
  if (first.year !== last.year) return `${first.day}.${first.month}.${first.year}–${last.day}.${last.month}.${last.year}`
  if (first.month !== last.month) return `${first.day}.${first.month}.–${last.day}.${last.month}.`
  return `${first.day}.–${last.day}.${last.month}.`
}
