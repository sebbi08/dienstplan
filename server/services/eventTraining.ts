import { and, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { cellKey } from '../../shared/domain/cells'
import { eventLastDay, type EventVisibility } from '../../shared/domain/calendarEvents'
import { trainingDays, trainingSkipReason, type TrainingSkipReason } from '../../shared/domain/eventTraining'
import type { IsoDate, Minutes } from '../../shared/domain/types'
import type { Warning } from '../../shared/domain/warnings'
import type { EntryDto, EventTrainingResultDto, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import { absenceCodes, calendarEventEmployees, calendarEventGroups, calendarEvents, employeeRequirements, entries } from '../db/schema'
import { logChange } from './changeLog'
import { describeCellAt } from './entries'
import { intendedParticipants } from './eventRequirements'
import { groupNames } from './groups'
import { closureOn, loadClosures, loadEmployees, loadEntries, type EmployeeRecord } from './queries'

/**
 * Pflichttermin as Fortbildung: an appointment with „Pflichttermin“ and „Ist eine Fortbildung – im Dienstplan eintragen“
 * (calendar_events.plan_training, only with times) puts a plan entry „Fortbildung“ with its time on each of its days
 * (trainingDays) for every participant, written like a plan change by hand: change log of a released month, a pending
 * change until the next release, `updated_by` the acting person. The entries name the appointment
 * (entries.calendar_event_id), so saving it again adds, changes, moves or removes exactly these; entries made by hand are
 * never touched (a generated entry changed by hand becomes one, entries.ts). Days a participant is away or busy get none
 * (trainingSkipReason) and are reported. With „Ganze Dauer als Arbeitszeit anrechnen“ the entries credit their whole time
 * (entries.full_credit, balance.ts).
 *
 * Participants: the people „Für wen gilt er?“ names (intendedParticipants); once the attendance is confirmed, those who
 * took part (ticked, or entered by hand on the last day) – the others' entries go with the confirmation.
 */

/** The appointment as this service reads it. */
interface TrainingEvent {
  id: number
  facilityId: number
  title: string
  date: IsoDate
  endDate: IsoDate | null
  start: Minutes | null
  end: Minutes | null
  visibility: EventVisibility
  requirementTypeId: number | null
  attendanceConfirmedAt: string | null
  planTraining: boolean
  trainingFullCredit: boolean
  groupIds: number[]
  employeeIds: number[]
}

const columns = {
  id: calendarEvents.id, facilityId: calendarEvents.facilityId, title: calendarEvents.title, date: calendarEvents.date,
  endDate: calendarEvents.endDate, start: calendarEvents.start, end: calendarEvents.end, visibility: calendarEvents.visibility,
  requirementTypeId: calendarEvents.requirementTypeId, attendanceConfirmedAt: calendarEvents.attendanceConfirmedAt,
  planTraining: calendarEvents.planTraining, trainingFullCredit: calendarEvents.trainingFullCredit,
}

function withLists(db: Db, rows: Omit<TrainingEvent, 'groupIds' | 'employeeIds'>[]): TrainingEvent[] {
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

/** The appointment puts Fortbildung entries into the plan: marked, a Pflichttermin, with times. */
function plansTraining(event: TrainingEvent): event is TrainingEvent & { start: Minutes; end: Minutes } {
  return event.planTraining && event.requirementTypeId !== null && event.start !== null && event.end !== null
}

/** The code Fortbildung (null when the codes lack it). */
function trainingCodeId(db: Db): number | null {
  return db.select({ id: absenceCodes.id }).from(absenceCodes).where(eq(absenceCodes.key, 'training')).get()?.id ?? null
}

/**
 * Who gets the Fortbildung: the intended participants; after „Teilnahme bestätigen“ only those who took part – an entry
 * of the kind from this appointment, or one entered by hand on its last day (which counts for it, eventRequirements.ts).
 */
function participantsOf(db: Db, event: TrainingEvent, staff: readonly EmployeeRecord[]): EmployeeRecord[] {
  if (event.attendanceConfirmedAt === null || event.requirementTypeId === null) return intendedParticipants(staff, event)
  const attended = new Set(db.select({ employeeId: employeeRequirements.employeeId }).from(employeeRequirements).where(or(
    eq(employeeRequirements.calendarEventId, event.id),
    and(
      eq(employeeRequirements.typeId, event.requirementTypeId), eq(employeeRequirements.date, eventLastDay(event)),
      isNull(employeeRequirements.calendarEventId),
    ),
  )).all().map(row => row.employeeId))
  return staff.filter(employee => attended.has(employee.id))
}

interface PlannedDay {
  employee: EmployeeRecord
  date: IsoDate
  /** null: the Fortbildung goes in. */
  skip: TrainingSkipReason | null
  /** The day's entries, without those made from this appointment. */
  others: EntryDto[]
  /** The day has an entry made from this appointment. */
  hasOwn: boolean
}

/** Every participant's every day of the appointment with what keeps the Fortbildung out (trainingSkipReason). */
function plannedDays(db: Db, event: TrainingEvent & { start: Minutes; end: Minutes }, staff: readonly EmployeeRecord[], from?: IsoDate, to?: IsoDate): PlannedDay[] {
  const people = participantsOf(db, event, staff)
  const days = trainingDays(event).filter(day => (from === undefined || day >= from) && (to === undefined || day <= to))
  if (people.length === 0 || days.length === 0) return []
  const closures = loadClosures(db, event.facilityId)
  const byCell = Map.groupBy(
    loadEntries(db, { employeeIds: people.map(employee => employee.id), from: days[0]!, to: days.at(-1)! }),
    entry => cellKey(entry.employeeId, entry.date),
  )
  const generated = new Set(db.select({ id: entries.id }).from(entries).where(eq(entries.calendarEventId, event.id)).all().map(row => row.id))
  const result: PlannedDay[] = []
  for (const employee of people) {
    for (const date of days) {
      const day = byCell.get(cellKey(employee.id, date)) ?? []
      const others = day.filter(entry => !generated.has(entry.id))
      const skip = trainingSkipReason({
        date, info: employee.info, closure: closureOn(closures, date) !== null, entries: others, span: { start: event.start, end: event.end },
      })
      result.push({ employee, date, skip, others, hasOwn: others.length < day.length })
    }
  }
  return result
}

const EMPTY: EventTrainingResultDto = { added: 0, changed: 0, removed: 0, skipped: [] }


/**
 * Brings the appointment's Fortbildung entries in line with it (call in the transaction that saved it): adds the missing,
 * changes those whose time, note or „volle Dauer“ differ, removes those of days or people no longer meant (also all of
 * them once „im Dienstplan eintragen“ or „Pflichttermin“ is off, or with `removeAll` before deleting it). Each written
 * cell is logged like a plan edit by `actor`. Returns what changed and the skipped days, or null when the appointment
 * plans nothing and had nothing to remove.
 */
export function syncEventTraining(
  tx: Db, actor: SessionUser, facilityId: number, eventId: number, options: { removeAll?: boolean; now?: Date } = {},
): EventTrainingResultDto | null {
  const row = tx.select(columns).from(calendarEvents).where(and(eq(calendarEvents.id, eventId), eq(calendarEvents.facilityId, facilityId))).get()
  if (!row) return null
  const event = withLists(tx, [row])[0]!
  const codeId = trainingCodeId(tx)
  const wanted = !options.removeAll && plansTraining(event) && codeId !== null
  const existing = tx.select().from(entries).where(eq(entries.calendarEventId, eventId)).all()
  if (!wanted && existing.length === 0) return null

  const now = (options.now ?? new Date()).toISOString()
  const names = groupNames(tx, facilityId)
  const result: EventTrainingResultDto = { ...EMPTY, skipped: [] }
  const desired = new Map<string, PlannedDay>()
  if (wanted) {
    for (const day of plannedDays(tx, event as TrainingEvent & { start: Minutes; end: Minutes }, loadEmployees(tx, facilityId))) {
      if (day.skip === null) {
        desired.set(cellKey(day.employee.id, day.date), day)
        continue
      }
      const group = result.skipped.find(item => item.employeeId === day.employee.id && item.reason === day.skip)
      if (group) group.dates.push(day.date)
      else result.skipped.push({ employeeId: day.employee.id, name: day.employee.name, reason: day.skip, dates: [day.date] })
    }
  }
  /** Writes one cell and logs it as the plan's change (a released month gets it in its change log). */
  const write = (cell: { employeeId: number; date: IsoDate }, change: () => void) => {
    const before = describeCellAt(tx, cell, names)
    change()
    logChange(tx, { facilityId, ...cell, field: 'entry', before, after: describeCellAt(tx, cell, names), actorId: actor.id, now })
  }
  // No note: the plan cells are seen by the whole staff, the appointment itself only by its audience (its title stays there).
  const values = {
    start: event.start, end: event.end, breakStart: null, breakEnd: null, note: null, fullCredit: event.trainingFullCredit,
  }
  const kept = new Set<string>()
  for (const entry of existing) {
    const key = cellKey(entry.employeeId, entry.date)
    const cell = { employeeId: entry.employeeId, date: entry.date }
    if (desired.has(key) && !kept.has(key)) {
      kept.add(key)
      const same = entry.absenceCodeId === codeId && entry.start === values.start && entry.end === values.end && entry.breakStart === null
        && entry.breakEnd === null && entry.note === values.note && entry.fullCredit === values.fullCredit
      if (same) continue
      write(cell, () => tx.update(entries).set({ ...values, absenceCodeId: codeId, updatedAt: now, updatedBy: actor.id }).where(eq(entries.id, entry.id)).run())
      result.changed += 1
      continue
    }
    write(cell, () => tx.delete(entries).where(eq(entries.id, entry.id)).run())
    result.removed += 1
  }
  for (const [key, day] of desired) {
    if (kept.has(key)) continue
    write({ employeeId: day.employee.id, date: day.date }, () => tx.insert(entries).values({
      ...values, employeeId: day.employee.id, date: day.date, kind: 'code', shiftTemplateId: null, absenceCodeId: codeId,
      countsAsStaff: true, helpFacilityId: null, groupId: null, homeOffice: false, closureId: null, calendarEventId: event.id,
      updatedAt: now, updatedBy: actor.id,
    }).run())
    result.added += 1
  }
  for (const item of result.skipped) item.dates.sort()
  return result
}

/** Whether the appointment has Fortbildung entries in the plan. */
export function hasTrainingEntries(db: Db, eventId: number): boolean {
  return db.select({ id: entries.id }).from(entries).where(eq(entries.calendarEventId, eventId)).limit(1).get() !== undefined
}

/**
 * The plan's hint „Fortbildung nicht eingetragen“ for the days of from–to: a participant of an appointment with „im
 * Dienstplan eintragen“ whose day has no Fortbildung because an entry lies in its time (trainingSkipReason 'conflict').
 * Gone once the day has a Fortbildung (made from it or by hand) or the entry in the way is moved.
 */
export function trainingConflictWarnings(db: Db, facilityId: number, from: IsoDate, to: IsoDate): Warning[] {
  const rows = db.select(columns).from(calendarEvents).where(and(
    eq(calendarEvents.facilityId, facilityId), eq(calendarEvents.planTraining, true), lte(calendarEvents.date, to),
    gte(sql`coalesce(${calendarEvents.endDate}, ${calendarEvents.date})`, from),
  )).all()
  const events = withLists(db, rows).filter(plansTraining)
  if (events.length === 0) return []
  const staff = loadEmployees(db, facilityId)
  return events.flatMap(event => plannedDays(db, event, staff, from, to)
    .filter(day => day.skip === 'conflict' && !day.hasOwn)
    .map((day): Warning => ({ type: 'training_conflict', date: day.date, employeeId: day.employee.id, title: event.title })))
}
