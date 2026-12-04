import type { EventVisibility } from '#shared/domain/calendarEvents'
import type { PermissionKey } from '#shared/domain/permissions'
import type { CalendarEventAudienceDto, CalendarEventDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { calendarEventTitle } from './calendarLanes'

/** The fields of the Termin dialog (EventDialog.vue). */
export interface EventForm {
  date: string; endDate: string; start: string; end: string; title: string; visibility: EventVisibility | null
  groupIds: number[]; employeeIds: number[]
  /** „Für alle sichtbar“ (only with „Bestimmte Personen“). */
  visibleToAll: boolean
  /** „Auch am Tablet“ (on by default; offered where the tablet sees the Termin: „Alle“ or „Für alle sichtbar“). */
  onTablet: boolean
  requirement: boolean; requirementTypeId: number | null
  training: boolean; trainingFullCredit: boolean; breakStart: string; breakEnd: string
  /** Days removed by hand to give back: `employeeId|date`. */
  restore: string[]
}

/**
 * A new Termin on `date`. From a person's day in the year calendar („Termin eintragen“ in its picker, `employeeId`):
 * „Bestimmte Personen“ with this person ticked – more can be added, „Für alle sichtbar“ stays off. From the day number
 * in the header (`employeeId` null): nothing chosen yet („Wer sieht den Termin?“ must be answered).
 */
export function newEventForm(date: string, employeeId: number | null): EventForm {
  return {
    date, endDate: '', start: '', end: '', title: '', visibility: employeeId === null ? null : 'employees', groupIds: [],
    employeeIds: employeeId === null ? [] : [employeeId], visibleToAll: false, onTablet: true, requirement: false, requirementTypeId: null,
    training: false, trainingFullCredit: false, breakStart: '', breakEnd: '', restore: [],
  }
}

/** „Termin eintragen“ in the picker of a person's day: only for whoever may edit the calendar (the server checks it too). */
export const mayAddPersonEvent = (can: (key: PermissionKey) => boolean): boolean => can('calendar.edit')

/**
 * „Termin eintragen“ for a person the Termin dialog cannot choose (left before today – the calendar still shows their
 * row for the year): the button is disabled with this hint, since the dialog would take them off the list anyway (as it
 * does with people who left on an existing Termin). '' = offered; also while the choosable people are not loaded yet.
 */
export function personEventBlockedNote(audience: Pick<CalendarEventAudienceDto, 'employees'> | null, employeeId: number): string {
  if (!audience || audience.employees.some(employee => employee.id === employeeId)) return ''
  return de.calendar.addPersonEventLeft
}

/** Whether the legend lists „Termin einer Person“: exactly when some row of the calendar carries a yellow strip. */
export const showsPersonEventLegend = (events: readonly Pick<CalendarEventDto, 'visibility' | 'employeeIds'>[] | null | undefined): boolean =>
  !!events?.some(event => event.visibility === 'employees' && event.employeeIds.length > 0)

/** The tooltip lines of the yellow marker in a person's row: each Termin of the day with its days and time. */
export const personEventLines = (events: readonly CalendarEventDto[]): string[] =>
  events.map(event => de.calendar.personEvent(calendarEventTitle(event)))
