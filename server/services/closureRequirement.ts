import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm'
import { closureLinkOf } from '../../shared/domain/calendarEvents'
import { can } from '../../shared/domain/permissions'
import type {
  ClosureDto, ClosureRequirementDto, ClosureRequirementInput, EventTrainingResultDto, SessionUser,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import { calendarEventEmployees, calendarEventGroups, calendarEvents, closures, requirementTypes } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { createCalendarEvent, deleteCalendarEvent, updateCalendarEvent, type CalendarEventInput, type CalendarEventOptions } from './calendar'
import { removedTrainingDays } from './eventTraining'

/**
 * „Ist ein Pflichttermin“ of a Schließzeit in „Schließtag“ mode (user decision 2026-12-02): the closure form makes ONE
 * Termin linked to the closure (calendar_events.closure_id) over the closure's days – a Pflichttermin of the chosen kind
 * with „Ist eine Fortbildung – im Dienstplan eintragen“ always on, its time, optional break, „Für wen gilt er?“ and
 * „Ganze Dauer als Arbeitszeit anrechnen“. From then on it is a Pflichttermin like any other (calendar.ts,
 * eventTraining.ts: on the Schließtag the cell shows only its time, the Schließtag stays; the weekend inside the closure
 * gets none) – only that it is changed and deleted at the closure (calendar.ts 409 event_closure_linked elsewhere),
 * always in the closure's transaction, with the Termin's own rules and checks (an invalid Termin rolls the closure back).
 *
 * Rights: the closures right (route) and, for anything touching the Termin – ticking, changing or removing it, new dates
 * or another mode of a closure that has one, deleting such a closure – the Pflichttermin right (employees.edit) and the
 * plan right (plan.edit), as making a Termin a Fortbildung in the plan needs both (403 closure_requirement_forbidden).
 * The label alone may always change (the Termin keeps its own title).
 */

/** Whether the actor may tick, change or remove a closure's Pflichttermin (and move or delete a closure that has one). */
export function mayChangeClosureRequirement(actor: Pick<SessionUser, 'permissions'>): boolean {
  return can(actor.permissions, 'employees.edit') && can(actor.permissions, 'plan.edit')
}

export function assertClosureRequirementRight(actor: Pick<SessionUser, 'permissions'>): void {
  if (!mayChangeClosureRequirement(actor)) throw new ServiceError(403, 'closure_requirement_forbidden')
}

/**
 * The id of the Termin linked to the closure (null = none): only while it is still its Pflichttermin (closureLinkOf –
 * one that lost its participants counts as an ordinary Termin, not shown, moved or deleted with the closure).
 */
export function linkedEventId(db: Db, closureId: number): number | null {
  const row = db.select({
    id: calendarEvents.id, closureId: calendarEvents.closureId, requirementTypeId: calendarEvents.requirementTypeId, visibility: calendarEvents.visibility,
  }).from(calendarEvents).where(eq(calendarEvents.closureId, closureId)).get()
  return row && closureLinkOf(row) !== null ? row.id : null
}

/** A link that no longer counts (closureLinkOf) is dropped before the closure gets a new Termin (one per closure). */
function dropStaleLink(tx: Db, closureId: number): void {
  tx.update(calendarEvents).set({ closureId: null }).where(eq(calendarEvents.closureId, closureId)).run()
}

/** The closure's save as the calendar takes it: the closure's days, the Termin's settings, the plan entries confirmed. */
function eventInput(closure: ClosureDto, requirement: ClosureRequirementInput): CalendarEventInput {
  return {
    date: closure.startDate, endDate: closure.endDate === closure.startDate ? null : closure.endDate,
    start: requirement.start, end: requirement.end, title: requirement.title, visibility: requirement.visibility,
    groupIds: requirement.groupIds, employeeIds: requirement.employeeIds, requirementTypeId: requirement.requirementTypeId,
    planTraining: true, trainingFullCredit: requirement.trainingFullCredit,
    trainingBreakStart: requirement.breakStart, trainingBreakEnd: requirement.breakEnd,
    ...(requirement.restoreTraining?.length ? { restoreTraining: requirement.restoreTraining } : {}),
    // The closure changes released months without asking (its bookings); its Termin goes along with it.
    confirmReleased: true,
  }
}

/** The linked Termin's own settings with the closure's (new) days: what a date move saves. */
function movedInput(db: Db, eventId: number, closure: ClosureDto): CalendarEventInput {
  const row = db.select().from(calendarEvents).where(eq(calendarEvents.id, eventId)).get()!
  return {
    date: closure.startDate, endDate: closure.endDate === closure.startDate ? null : closure.endDate,
    start: row.start, end: row.end, title: row.title, visibility: row.visibility,
    groupIds: db.select({ id: calendarEventGroups.groupId }).from(calendarEventGroups).where(eq(calendarEventGroups.eventId, eventId)).all().map(item => item.id),
    employeeIds: db.select({ id: calendarEventEmployees.employeeId }).from(calendarEventEmployees)
      .where(eq(calendarEventEmployees.eventId, eventId)).all().map(item => item.id),
    confirmReleased: true,
  }
}

/**
 * Whether saving the closure touches its Termin: a requirement sent (object, or null removing an existing one), or – with
 * a Termin linked – new dates or another mode. The caller then needs assertClosureRequirementRight.
 */
export function touchesRequirement(
  current: Pick<ClosureDto, 'startDate' | 'endDate' | 'mode'> | null, linked: boolean,
  next: Pick<ClosureDto, 'startDate' | 'endDate' | 'mode'> & { requirement?: ClosureRequirementInput | null },
): boolean {
  if (next.requirement) return true
  if (!linked) return false
  if (next.requirement === null) return true
  return current === null || current.startDate !== next.startDate || current.endDate !== next.endDate || current.mode !== next.mode
}

/**
 * Brings the closure's Termin in line with the save (call in the closure's transaction, after its bookings):
 * - a requirement on a closure in „Urlaub“ mode: 400 closure_requirement_mode;
 * - an object makes the Termin (linked to the closure) or changes it; null removes it;
 * - left out: a closure in „Urlaub“ mode now loses it (asked first in the form), new dates move it, otherwise it stays.
 * Removing uses the Termin's delete rules: its Fortbildung entries from today on go, confirmed participations stay with
 * the people (their link goes). Returns what the Termin did to the plan (the Termin dialog's after-save result), null
 * when nothing.
 */
export function syncClosureRequirement(
  tx: Db, actor: SessionUser, facilityId: number, closure: ClosureDto, requirement: ClosureRequirementInput | null | undefined, now: Date,
): EventTrainingResultDto | null {
  if (requirement && closure.mode !== 'closure_day') throw new ServiceError(400, 'closure_requirement_mode')
  const linked = linkedEventId(tx, closure.id)
  const options: CalendarEventOptions = { mayRecord: true, mayPlan: true, actor, now, closureId: closure.id }
  if (requirement) {
    if (linked === null) {
      dropStaleLink(tx, closure.id)
      return createCalendarEvent(tx, facilityId, eventInput(closure, requirement), options).planEntries ?? null
    }
    return updateCalendarEvent(tx, facilityId, linked, eventInput(closure, requirement), options)
  }
  if (linked === null) return null
  if (requirement === null || closure.mode !== 'closure_day') return deleteCalendarEvent(tx, facilityId, linked, options)
  const row = tx.select({ date: calendarEvents.date, endDate: calendarEvents.endDate }).from(calendarEvents).where(eq(calendarEvents.id, linked)).get()!
  if (row.date !== closure.startDate || (row.endDate ?? row.date) !== closure.endDate) {
    return updateCalendarEvent(tx, facilityId, linked, movedInput(tx, linked, closure), options)
  }
  return null
}

/** Before the closure is deleted (in its transaction): its Termin goes with the Termin's delete rules. */
export function removeClosureRequirement(tx: Db, actor: SessionUser, facilityId: number, closureId: number, now: Date): void {
  const linked = linkedEventId(tx, closureId)
  if (linked !== null) deleteCalendarEvent(tx, facilityId, linked, { mayRecord: true, mayPlan: true, actor, now, closureId })
}

/** The facility's closures' Termine as the closures page shows them, by closure id (only those with a kind). */
export function closureRequirements(db: Db, facilityId: number): Map<number, ClosureRequirementDto> {
  const rows = db.select({ event: calendarEvents, typeName: requirementTypes.name }).from(calendarEvents)
    .innerJoin(closures, eq(closures.id, calendarEvents.closureId))
    .innerJoin(requirementTypes, eq(requirementTypes.id, calendarEvents.requirementTypeId))
    .where(and(eq(calendarEvents.facilityId, facilityId), isNotNull(calendarEvents.closureId))).all()
  if (rows.length === 0) return new Map()
  const ids = rows.map(row => row.event.id)
  const groupRows = db.select().from(calendarEventGroups).where(inArray(calendarEventGroups.eventId, ids)).orderBy(asc(calendarEventGroups.groupId)).all()
  const personRows = db.select().from(calendarEventEmployees).where(inArray(calendarEventEmployees.eventId, ids))
    .orderBy(asc(calendarEventEmployees.employeeId)).all()
  return new Map(rows.filter(({ event }) => closureLinkOf(event) !== null && event.start !== null && event.end !== null).map(({ event, typeName }) => [
    event.closureId!,
    {
      eventId: event.id, title: event.title, requirementTypeId: event.requirementTypeId!, typeName, start: event.start!, end: event.end!,
      breakStart: event.trainingBreakStart, breakEnd: event.trainingBreakEnd,
      visibility: event.visibility as ClosureRequirementDto['visibility'],
      groupIds: groupRows.filter(row => row.eventId === event.id).map(row => row.groupId),
      employeeIds: personRows.filter(row => row.eventId === event.id).map(row => row.employeeId),
      trainingFullCredit: event.trainingFullCredit, confirmedAt: event.attendanceConfirmedAt, removed: removedTrainingDays(db, event.id),
    },
  ]))
}
