import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm'
import { eventLastDay, type EventVisibility } from '../../shared/domain/calendarEvents'
import { dateRange } from '../../shared/domain/dates'
import { spanCovers } from '../../shared/domain/longAbsence'
import { retentionDueDates, type RetentionSettings } from '../../shared/domain/retention'
import { employmentStart } from '../../shared/domain/targets'
import type { IsoDate } from '../../shared/domain/types'
import type {
  EmployeeRequirementsDto, EventAttendanceDto, EventTrainingResultDto, MyRequirementsDto, PlannedRequirementDto, SessionUser,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import { calendarEventEmployees, calendarEventGroups, calendarEvents, employeeRequirements, employees, requirementTypes } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { isMonthReleased } from './changeLog'
import { removeTrainingOf, trainingRecord } from './eventTraining'
import { listGroups } from './groups'
import { absenceSpansOf } from './longAbsence'
import { loadEmployees, type EmployeeRecord } from './queries'
import { addRequirementRecord } from './requirements'
import { getRetentionSettings } from './retentionSettings'

/**
 * Pflichttermine as appointments („Pflichttermin“ in the appointment dialog): an appointment names a kind of mandatory
 * appointment (calendar_events.requirement_type_id), and the people „Wer sieht den Termin?“ names are its participants
 * (everyone / the home groups / the chosen people). Before it: „geplant am …“ at the kind of each participant. From its
 * (last) day on: the Leitung confirms who took part („Teilnahme bestätigen“); each ticked person gets an entry of the kind
 * on the last day, exactly as if entered by hand (addRequirementRecord, so its rules apply), linked to the appointment
 * (employee_requirements.calendar_event_id): a new confirmation changes or removes only these entries.
 */

/** The appointment as this service reads it. */
interface RequirementEvent {
  id: number
  facilityId: number
  title: string
  date: IsoDate
  endDate: IsoDate | null
  visibility: EventVisibility
  requirementTypeId: number | null
  attendanceConfirmedAt: string | null
  groupIds: number[]
  employeeIds: number[]
}

const columns = {
  id: calendarEvents.id, facilityId: calendarEvents.facilityId, title: calendarEvents.title, date: calendarEvents.date,
  endDate: calendarEvents.endDate, visibility: calendarEvents.visibility, requirementTypeId: calendarEvents.requirementTypeId,
  attendanceConfirmedAt: calendarEvents.attendanceConfirmedAt,
}

/** The appointments' rows with their chosen groups and people. */
function withLists(db: Db, rows: Omit<RequirementEvent, 'groupIds' | 'employeeIds'>[]): RequirementEvent[] {
  if (rows.length === 0) return []
  const ids = rows.map(row => row.id)
  const groupRows = db.select().from(calendarEventGroups).where(inArray(calendarEventGroups.eventId, ids)).all()
  const personRows = db.select().from(calendarEventEmployees).where(inArray(calendarEventEmployees.eventId, ids)).all()
  return rows.map(row => ({
    ...row,
    groupIds: groupRows.filter(item => item.eventId === row.id).map(item => item.groupId),
    employeeIds: personRows.filter(item => item.eventId === row.id).map(item => item.employeeId),
  }))
}

/** The facility's Pflichttermin appointment with this id: 404 event_not_found, 400 event_not_requirement for an ordinary one. */
function requirementEvent(db: Db, facilityId: number, id: number): RequirementEvent & { requirementTypeId: number } {
  const row = db.select(columns).from(calendarEvents).where(and(eq(calendarEvents.id, id), eq(calendarEvents.facilityId, facilityId))).get()
  if (!row) throw new ServiceError(404, 'event_not_found')
  if (row.requirementTypeId === null) throw new ServiceError(400, 'event_not_requirement')
  return withLists(db, [row])[0]! as RequirementEvent & { requirementTypeId: number }
}

/** Start of employment as the Pflichttermine count it: „beschäftigt seit“, else the first weekly hours (null = unknown). */
const startOf = (employee: EmployeeRecord): IsoDate | null => employee.employedSince ?? employmentStart(employee.info)

/**
 * The facility's own employees the appointment is meant for: everyone (`all`), those whose home group is one of the
 * chosen (`groups`; the home group as it is now – the app keeps no history of it), the chosen people (`employees`);
 * nobody for 'leaders'. Not those who left before its first day, nor those starting after its last day.
 */
export function intendedParticipants(employeesOfFacility: readonly EmployeeRecord[], event: Pick<RequirementEvent, 'date' | 'endDate' | 'visibility' | 'groupIds' | 'employeeIds'>): EmployeeRecord[] {
  const last = eventLastDay(event)
  return employeesOfFacility.filter((employee) => {
    if (employee.leftOn !== null && employee.leftOn < event.date) return false
    const start = startOf(employee)
    if (start !== null && start > last) return false
    switch (event.visibility) {
      case 'all': return true
      case 'groups': return employee.groupId !== null && event.groupIds.includes(employee.groupId)
      case 'employees': return event.employeeIds.includes(employee.id)
      default: return false
    }
  })
}

/** The entries an appointment's confirmation created, of the facility's own employees. */
function linkedEntries(db: Db, facilityId: number, eventId: number) {
  return db.select({ id: employeeRequirements.id, employeeId: employeeRequirements.employeeId, typeId: employeeRequirements.typeId, date: employeeRequirements.date })
    .from(employeeRequirements)
    .innerJoin(employees, eq(employees.id, employeeRequirements.employeeId))
    .where(and(eq(employeeRequirements.calendarEventId, eventId), eq(employees.facilityId, facilityId))).all()
}

/** Employees with an entry of the kind on that day entered by hand (not from an appointment). */
function handEnteredOn(db: Db, employeeIds: number[], typeId: number, date: IsoDate): Set<number> {
  if (employeeIds.length === 0) return new Set()
  return new Set(db.select({ employeeId: employeeRequirements.employeeId }).from(employeeRequirements).where(and(
    inArray(employeeRequirements.employeeId, employeeIds), eq(employeeRequirements.typeId, typeId), eq(employeeRequirements.date, date),
    isNull(employeeRequirements.calendarEventId),
  )).all().map(row => row.employeeId))
}

/**
 * Someone who left and whose Pflichttermine may be deleted by now (Löschfristen: „Beurteilungen und Zeugnisse“, the
 * category of these entries, deleteAssessmentData). The app does not note which categories were deleted, so it goes by
 * the period: a confirmation must not bring back entries the retention removed.
 */
function pastRetention(employee: EmployeeRecord, settings: RetentionSettings, today: IsoDate): boolean {
  return employee.leftOn !== null && retentionDueDates(employee.leftOn, settings).assessment <= today
}

/**
 * The people of „Teilnahme bestätigen“: the intended ones now, anyone an earlier confirmation recorded, and anyone the
 * appointment's Fortbildung went into the plan for (eventTraining.ts – who was meant on those days, even if the groups
 * have changed since) – without those past the retention (pastRetention; counted in `skipped`, their entries are left as
 * they are) and without those in a long absence on every day of it (`absent`, nothing is added or removed for them).
 */
function attendanceRoster(db: Db, facilityId: number, event: RequirementEvent & { requirementTypeId: number }, today: IsoDate) {
  const staff = loadEmployees(db, facilityId)
  const linked = linkedEntries(db, facilityId, event.id)
  const linkedIds = new Set(linked.map(entry => entry.employeeId))
  const intended = new Set(intendedParticipants(staff, event).map(employee => employee.id))
  const training = trainingRecord(db, event.id)
  const settings = getRetentionSettings(db, facilityId)
  const meant = staff.filter(employee => intended.has(employee.id) || linkedIds.has(employee.id) || training.people.has(employee.id))
  const listed = meant.filter(employee => !pastRetention(employee, settings, today))
  const recordDate = eventLastDay(event)
  const hand = handEnteredOn(db, listed.map(employee => employee.id), event.requirementTypeId, recordDate)
  // Meant for it but away on every day of it – a long absence of any kind (Langzeitkrank, Kur/Reha, Sonstiges, a booked
  // Mutterschutz, a full Elternzeit; absenceSpansOf): not offered, named as „abwesend“ (no reason). Only an explicit
  // record of their attendance keeps them on the list: an earlier confirmation or the entry of the kind made by hand on
  // the day. The appointment's Fortbildung in the plan does not – it was made before the absence was known (none is
  // made on a day of it) and is named at the absence („bitte entfernen“).
  const spans = absenceSpansOf(db, listed)
  const days = dateRange(event.date, recordDate)
  const awayThroughout = new Set(listed.filter(employee => days.every(date => (spans.get(employee.id) ?? []).some(span => spanCovers(span, date))))
    .map(employee => employee.id))
  const recorded = (employee: EmployeeRecord) => linkedIds.has(employee.id) || hand.has(employee.id)
  const away = (employee: EmployeeRecord) => awayThroughout.has(employee.id) && !recorded(employee)
  const absent = listed.filter(away)
  const people = listed.filter(employee => !away(employee))
  return {
    people, absent, linked, linkedIds, hand, recordDate, skipped: meant.length - listed.length, trainingDates: training.dates,
    trainingRemoved: training.removed, awayThroughout,
  }
}

/** „Teilnahme bestätigen“: the appointment and its people, ticked as they would be saved now. */
export function getEventAttendance(db: Db, facilityId: number, eventId: number, today: IsoDate): EventAttendanceDto {
  const event = requirementEvent(db, facilityId, eventId)
  const type = db.select({ name: requirementTypes.name }).from(requirementTypes).where(eq(requirementTypes.id, event.requirementTypeId)).get()!
  const { people, absent, linkedIds, hand, recordDate, skipped, trainingDates, trainingRemoved, awayThroughout } = attendanceRoster(db, facilityId, event, today)
  const groupNames = new Map(listGroups(db, facilityId).map(group => [group.id, group.name]))
  const groupOf = (employee: EmployeeRecord) => (employee.groupId === null ? null : groupNames.get(employee.groupId) ?? null)
  const confirmed = event.attendanceConfirmedAt !== null
  const listed = people.flatMap(employee => trainingDates.get(employee.id) ?? [])
  const months = [...new Set(listed.map(date => date.slice(0, 7)))].sort()
  return {
    eventId: event.id, title: event.title, date: event.date, endDate: event.endDate, typeName: type.name, recordDate,
    canConfirm: recordDate <= today, confirmedAt: event.attendanceConfirmedAt, retentionSkipped: skipped,
    absent: absent.map(employee => ({ employeeId: employee.id, name: employee.name, groupName: groupOf(employee) })),
    people: people.map(employee => ({
      employeeId: employee.id, name: employee.name,
      groupName: groupOf(employee),
      // Still with a Fortbildung from it in the plan: not marked as absent so far (that would have removed it). Its
      // Fortbildung removed in the plan by hand: the Leitung took the person out – unticked (said beside the name). Away
      // on every day of it: ticked only by an explicit record (an earlier confirmation, an entry by hand), never by
      // the Fortbildung alone.
      attended: hand.has(employee.id) || (awayThroughout.has(employee.id)
        ? linkedIds.has(employee.id)
        : confirmed ? linkedIds.has(employee.id) || trainingDates.has(employee.id) : !trainingRemoved.has(employee.id)),
      handEntered: hand.has(employee.id),
      trainingDates: trainingDates.get(employee.id) ?? [],
      trainingRemoved: trainingRemoved.has(employee.id),
    })),
    releasedTrainingMonths: months.filter(month => isMonthReleased(db, facilityId, `${month}-01`)),
  }
}

/**
 * Saves „Teilnahme bestätigen“: every ticked person (`attended`) of the roster gets an entry of the kind on the last day
 * (an earlier one from this appointment is kept or moved to that day and kind); for everyone else of the roster the
 * entries from this appointment go – hand-entered ones never. A hand-entered entry of the kind on that day counts for
 * the appointment: none is added, and one from this appointment goes (no two entries of a day; the hand-entered one
 * stays unlinked). Only from the (last) day on (400 event_not_over); a person not on the roster (also one past the
 * retention): 400 attendance_person_invalid.
 * When the appointment's Fortbildung is in the plan (eventTraining.ts), the plan follows in the same transaction: those
 * marked as not attended lose the Fortbildung entries made from it, on every day (also in a released month) – logged as
 * plan changes of `plan.actor`; nobody gets one added (the plan's past is its record). Removing needs `plan.mayPlan`
 * (plan.edit, 403 event_training_plan_right otherwise). Returns what changed in the plan (null when the appointment has
 * nothing there).
 */
export function confirmEventAttendance(
  db: Db, facilityId: number, eventId: number, attended: readonly number[], today: IsoDate, now: Date = new Date(),
  plan: { actor?: SessionUser; mayPlan?: boolean } = {},
): EventTrainingResultDto | null {
  const event = requirementEvent(db, facilityId, eventId)
  const { people, linked, hand, recordDate } = attendanceRoster(db, facilityId, event, today)
  if (recordDate > today) throw new ServiceError(400, 'event_not_over')
  const roster = new Set(people.map(employee => employee.id))
  const ticked = new Set(attended)
  if ([...ticked].some(id => !roster.has(id))) throw new ServiceError(400, 'attendance_person_invalid')
  return db.transaction((tx) => {
    for (const employee of people) {
      const own = linked.filter(entry => entry.employeeId === employee.id)
      // Unticked, or the day entered by hand (that entry counts): the entries from this appointment go.
      if (!ticked.has(employee.id) || hand.has(employee.id)) {
        if (own.length) tx.delete(employeeRequirements).where(inArray(employeeRequirements.id, own.map(entry => entry.id))).run()
        continue
      }
      if (own.length) {
        tx.update(employeeRequirements).set({ date: recordDate, typeId: event.requirementTypeId })
          .where(inArray(employeeRequirements.id, own.map(entry => entry.id))).run()
        continue
      }
      // As if entered by hand: the same checks (own employee, own kind, no day ahead, no note where none is allowed).
      const id = addRequirementRecord(tx, facilityId, employee.id, { typeId: event.requirementTypeId, date: recordDate }, today)
      tx.update(employeeRequirements).set({ calendarEventId: event.id }).where(eq(employeeRequirements.id, id)).run()
    }
    tx.update(calendarEvents).set({ attendanceConfirmedAt: now.toISOString() }).where(eq(calendarEvents.id, event.id)).run()
    if (!plan.actor) return null
    // Only those marked as not attended lose their Fortbildung (a hand-entered Pflichttermin counts as attended); the
    // plan's past is the record, so nobody gets one added.
    const notAttended = people.filter(employee => !ticked.has(employee.id) && !hand.has(employee.id)).map(employee => employee.id)
    const planEntries = removeTrainingOf(tx, plan.actor, facilityId, event.id, notAttended, now)
    if (planEntries !== null && planEntries.removed > 0 && !plan.mayPlan) throw new ServiceError(403, 'event_training_plan_right')
    return planEntries
  })
}

/**
 * A Pflichttermin appointment changed (updateCalendarEvent, in its transaction): the entries its confirmation created
 * follow it – to the new last day and kind (where that day and kind are entered by hand already, the one from here goes:
 * no two entries of a day, as on confirming); with „Pflichttermin“ taken off they stay as entered by hand (no link) and
 * the confirmation goes. A confirmed appointment cannot move ahead of today (400 event_confirmed_future): its entries
 * would lie in the future. Nothing to do before a confirmation.
 */
export function followConfirmedEvent(
  tx: Db, eventId: number,
  before: { requirementTypeId: number | null; attendanceConfirmedAt: string | null },
  after: { requirementTypeId: number | null; date: IsoDate; endDate: IsoDate | null },
  today: IsoDate,
): { attendanceConfirmedAt: string | null } {
  if (before.attendanceConfirmedAt === null || before.requirementTypeId === null || after.requirementTypeId === null) {
    if (before.attendanceConfirmedAt !== null) {
      tx.update(employeeRequirements).set({ calendarEventId: null }).where(eq(employeeRequirements.calendarEventId, eventId)).run()
    }
    return { attendanceConfirmedAt: null }
  }
  const last = eventLastDay(after)
  if (last > today) throw new ServiceError(400, 'event_confirmed_future')
  const linked = tx.select({ id: employeeRequirements.id, employeeId: employeeRequirements.employeeId }).from(employeeRequirements)
    .where(eq(employeeRequirements.calendarEventId, eventId)).all()
  const hand = handEnteredOn(tx, linked.map(entry => entry.employeeId), after.requirementTypeId, last)
  const repeated = linked.filter(entry => hand.has(entry.employeeId)).map(entry => entry.id)
  if (repeated.length) tx.delete(employeeRequirements).where(inArray(employeeRequirements.id, repeated)).run()
  tx.update(employeeRequirements).set({ date: last, typeId: after.requirementTypeId })
    .where(eq(employeeRequirements.calendarEventId, eventId)).run()
  return { attendanceConfirmedAt: before.attendanceConfirmedAt }
}

/**
 * An entry entered by hand (POST /api/employees/:id/requirements, in its transaction): an entry of the same person, kind
 * and day from a confirmed appointment goes – the hand-entered one counts for it (as on confirming: no two entries of a
 * day). The appointment's „Teilnahme bestätigen“ then shows the person as entered by hand.
 */
export function dropLinkedRepeats(tx: Db, recordId: number): void {
  const record = tx.select({ employeeId: employeeRequirements.employeeId, typeId: employeeRequirements.typeId, date: employeeRequirements.date })
    .from(employeeRequirements).where(eq(employeeRequirements.id, recordId)).get()
  if (!record) return
  tx.delete(employeeRequirements).where(and(
    eq(employeeRequirements.employeeId, record.employeeId), eq(employeeRequirements.typeId, record.typeId),
    eq(employeeRequirements.date, record.date), isNotNull(employeeRequirements.calendarEventId),
  )).run()
}

/** The facility's Pflichttermin appointments not confirmed whose last day is on or after `from` and first day on or before `to`. */
function unconfirmedEvents(db: Db, facilityId: number, where: { lastFrom?: IsoDate; lastTo?: IsoDate }): RequirementEvent[] {
  const last = sql<string>`coalesce(${calendarEvents.endDate}, ${calendarEvents.date})`
  return withLists(db, db.select(columns).from(calendarEvents).where(and(
    eq(calendarEvents.facilityId, facilityId), isNotNull(calendarEvents.requirementTypeId), isNull(calendarEvents.attendanceConfirmedAt),
    where.lastFrom === undefined ? undefined : gte(last, where.lastFrom),
    where.lastTo === undefined ? undefined : lte(last, where.lastTo),
  )).orderBy(asc(calendarEvents.date), asc(calendarEvents.id)).all())
}

/**
 * „geplant am …“: per employee and kind (key `employeeId:typeId`) the earliest Pflichttermin appointment ahead (last day
 * today or later, not confirmed) the employee is meant for (intendedParticipants).
 */
export function plannedRequirements(db: Db, facilityId: number, today: IsoDate): Map<string, PlannedRequirementDto> {
  const planned = new Map<string, PlannedRequirementDto>()
  const events = unconfirmedEvents(db, facilityId, { lastFrom: today })
  if (events.length === 0) return planned
  const staff = loadEmployees(db, facilityId)
  for (const event of events) {
    for (const employee of intendedParticipants(staff, event)) {
      const key = `${employee.id}:${event.requirementTypeId}`
      if (!planned.has(key)) planned.set(key, { eventId: event.id, date: event.date, endDate: event.endDate })
    }
  }
  return planned
}

/** The employee page's Pflichttermine with „geplant am …“ at each kind an appointment ahead is planned for. */
export function withPlannedRequirements(
  db: Db, facilityId: number, employeeId: number, dto: EmployeeRequirementsDto, today: IsoDate,
): EmployeeRequirementsDto {
  const planned = plannedRequirements(db, facilityId, today)
  return {
    ...dto,
    kinds: dto.kinds.map((kind) => {
      const next = planned.get(`${employeeId}:${kind.type.id}`)
      return next ? { ...kind, planned: next } : kind
    }),
  }
}

/**
 * „Meine Pflichttermine“ with the same „geplant am …“ as the employee list: at each kind the next Pflichttermin
 * appointment the viewer's employee is meant for, in their home facility – only its days (no event id).
 */
export function withMyPlannedRequirements(db: Db, viewer: SessionUser, dto: MyRequirementsDto, today: IsoDate): MyRequirementsDto {
  const employee = viewer.employeeId === null
    ? undefined
    : db.select({ id: employees.id, facilityId: employees.facilityId }).from(employees).where(eq(employees.id, viewer.employeeId)).get()
  if (!employee) return dto
  const planned = plannedRequirements(db, employee.facilityId, today)
  return {
    ...dto,
    kinds: dto.kinds.map((kind) => {
      const next = planned.get(`${employee.id}:${kind.type.id}`)
      return next ? { ...kind, planned: { date: next.date, endDate: next.endDate } } : kind
    }),
  }
}

/**
 * For „Offen für dich“ of the Leitung: the facility's Pflichttermin appointments from their (last) day on whose
 * attendance is not confirmed yet, earliest first.
 */
export function unconfirmedAttendance(db: Db, facilityId: number, today: IsoDate): { id: number; date: IsoDate }[] {
  return unconfirmedEvents(db, facilityId, { lastTo: today }).map(event => ({ id: event.id, date: event.date }))
}
