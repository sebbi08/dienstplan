import { and, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm'
import { cellKey, isTimedTraining } from '../../shared/domain/cells'
import { eventLastDay, type EventVisibility } from '../../shared/domain/calendarEvents'
import { isWeekend, todayIso } from '../../shared/domain/dates'
import { trainingDays, trainingSkipReason, visibleSkipReason, type TrainingSkipReason } from '../../shared/domain/eventTraining'
import { can } from '../../shared/domain/permissions'
import { dailyTarget } from '../../shared/domain/targets'
import type { IsoDate, Minutes } from '../../shared/domain/types'
import type { Warning } from '../../shared/domain/warnings'
import type { EntryDto, EventTrainingRemovedDayDto, EventTrainingResultDto, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  absenceCodes, calendarEventEmployees, calendarEventGroups, calendarEvents, closures, employeeRequirements, employees, entries,
  eventTrainingDays,
} from '../db/schema'
import { logChange } from './changeLog'
import { describeCellAt } from './entries'
import { intendedParticipants } from './eventRequirements'
import { groupNames } from './groups'
import { bookedMaternityDates } from './maternity'
import { loadEmployees, loadEntries, type EmployeeRecord } from './queries'

/**
 * Pflichttermin as Fortbildung: an appointment with „Pflichttermin“ and „Ist eine Fortbildung – im Dienstplan eintragen“
 * (calendar_events.plan_training, only with times) puts a plan entry „Fortbildung“ with its time (and its break, if one is
 * given) on each of its days (trainingDays, the weekend included) for every participant, written like a plan change by
 * hand: change log of a released month, a pending change until the next release, `updated_by` the acting person. The
 * entries name the appointment (entries.calendar_event_id), so saving it again adds, changes, moves or removes exactly
 * these; entries made by hand are never touched (a generated entry changed by hand becomes one, entries.ts). Days a
 * participant is away or busy get none (trainingSkipReason) and are reported. With „Ganze Dauer als Arbeitszeit
 * anrechnen“ the entries credit their whole time less the break (entries.full_credit, balance.ts).
 *
 * On a Schließtag (the person's booking of a closure in „Schließtag“ mode, closureDayBookings) the Fortbildung goes in
 * beside the booking, which stays: the cell shows only the time (shownCellEntries), the day credits the Schließtag – or,
 * with „Ganze Dauer“, the course time instead (creditsFullDuration). A closure in „Schließtag“ mode booked later keeps
 * these entries and goes in beside them (closures.ts); one turned into „Urlaub“ removes them. A Fortbildung with times
 * entered by hand on a Schließtag gets the same shape (entries.ts); one like the appointment's becomes the appointment's
 * own when the person is meant (courseToTakeOver, takeOverCourse), instead of a second one.
 *
 * What stays as it is:
 * - Days before today: only creating the appointment writes them (or switching „im Dienstplan eintragen“ on for one that
 *   never planned any, which is like creating it). Saving it again changes nothing there – a past day's
 *   entries are the record of who was there, whatever the groups say now. Only „Teilnahme bestätigen“ takes the entries
 *   of the people marked as not attended (removeTrainingOf), on any day.
 * - Days removed by hand: event_training_days notes every day the appointment put a Fortbildung on; a noted day without
 *   its entry was removed (or changed) by hand, and saving again leaves it out (reason `removed`) until the appointment
 *   dialog restores it.
 *
 * Participants: the people „Für wen gilt er?“ names (intendedParticipants); once the attendance is confirmed, those who
 * took part (ticked, or entered by hand on the last day).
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
  trainingBreakStart: Minutes | null
  trainingBreakEnd: Minutes | null
  /** The Schließzeit it belongs to (closureRequirement.ts): its Fortbildung skips the weekend inside the closure. */
  closureId: number | null
  groupIds: number[]
  employeeIds: number[]
}

const columns = {
  id: calendarEvents.id, facilityId: calendarEvents.facilityId, title: calendarEvents.title, date: calendarEvents.date,
  endDate: calendarEvents.endDate, start: calendarEvents.start, end: calendarEvents.end, visibility: calendarEvents.visibility,
  requirementTypeId: calendarEvents.requirementTypeId, attendanceConfirmedAt: calendarEvents.attendanceConfirmedAt,
  planTraining: calendarEvents.planTraining, trainingFullCredit: calendarEvents.trainingFullCredit,
  trainingBreakStart: calendarEvents.trainingBreakStart, trainingBreakEnd: calendarEvents.trainingBreakEnd,
  closureId: calendarEvents.closureId,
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

/** The days the appointment noted as given (event_training_days), as cell keys. */
function notedDays(db: Db, eventId: number) {
  return db.select().from(eventTrainingDays).where(eq(eventTrainingDays.eventId, eventId)).all()
}

/** The noted days without their entry: removed (or changed) by hand. */
function removedByHand(db: Db, eventId: number): Set<string> {
  const linked = new Set(db.select({ employeeId: entries.employeeId, date: entries.date }).from(entries)
    .where(eq(entries.calendarEventId, eventId)).all().map(row => cellKey(row.employeeId, row.date)))
  return new Set(notedDays(db, eventId).map(row => cellKey(row.employeeId, row.date)).filter(key => !linked.has(key)))
}

/**
 * The ids of the people's bookings of a closure in „Schließtag“ mode (closures.mode 'closure_day', home entries) from–to:
 * no reason to leave the Fortbildung out – it goes in beside them, the Schließtag stays (trainingSkipReason, closureDay).
 * A booking of an „Urlaub“ closure (also a joiner's day booked as Schließtag for want of leave) is none of them.
 */
export function closureDayBookings(db: Db, employeeIds: readonly number[], from: IsoDate, to: IsoDate): Set<number> {
  if (employeeIds.length === 0) return new Set()
  return new Set(db.select({ id: entries.id }).from(entries).innerJoin(closures, eq(closures.id, entries.closureId)).where(and(
    eq(closures.mode, 'closure_day'), inArray(entries.employeeId, [...employeeIds]), gte(entries.date, from), lte(entries.date, to),
    isNull(entries.helpFacilityId),
  )).all().map(row => row.id))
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
  /**
   * A Fortbildung entered by hand on a Schließtag that the appointment takes over as its own instead of adding a second
   * one (takeOverCourse; which ones: courseToTakeOver).
   */
  adopt: EntryDto | null
}

/**
 * Every participant's every day of the appointment (from–to) with what keeps the Fortbildung out (trainingSkipReason;
 * `removed` for a day in `removed`, cell keys, that would otherwise get one).
 */
function plannedDays(
  db: Db, event: TrainingEvent & { start: Minutes; end: Minutes }, staff: readonly EmployeeRecord[],
  range: { from?: IsoDate | null; to?: IsoDate } = {}, removed: ReadonlySet<string> = new Set(),
): PlannedDay[] {
  const people = participantsOf(db, event, staff)
  // The Pflichttermin of a Schließzeit is held on its Schließtage: a Saturday or Sunday inside the closure gets none
  // (the closure books no weekend either), and is not listed as left out.
  const days = trainingDays(event).filter(day => (range.from == null || day >= range.from) && (range.to === undefined || day <= range.to)
    && (event.closureId === null || !isWeekend(day)))
  if (people.length === 0 || days.length === 0) return []
  const byCell = Map.groupBy(
    loadEntries(db, { employeeIds: people.map(employee => employee.id), from: days[0]!, to: days.at(-1)! }),
    entry => cellKey(entry.employeeId, entry.date),
  )
  const generated = new Set(db.select({ id: entries.id }).from(entries).where(eq(entries.calendarEventId, event.id)).all().map(row => row.id))
  const closureDays = closureDayBookings(db, people.map(employee => employee.id), days[0]!, days.at(-1)!)
  // A booked Mutterschutz is a long absence on every day of it, also where its code is not in the cell (a Saturday).
  const maternity = new Set([...bookedMaternityDates(db, people.map(employee => employee.id))]
    .flatMap(([employeeId, dates]) => dates.map(date => cellKey(employeeId, date))))
  // Entries made from any appointment: never taken over by another one.
  const linked = new Set(db.select({ id: entries.id }).from(entries).where(and(
    isNotNull(entries.calendarEventId), inArray(entries.employeeId, people.map(employee => employee.id)),
    gte(entries.date, days[0]!), lte(entries.date, days.at(-1)!),
  )).all().map(row => row.id))
  // The Pflichttermin of a Schließzeit: the people's bookings of that very closure (its own Schließtage).
  const ownClosureDays = new Set(event.closureId === null
    ? []
    : db.select({ id: entries.id }).from(entries).where(and(
        eq(entries.closureId, event.closureId), inArray(entries.employeeId, people.map(employee => employee.id)),
        gte(entries.date, days[0]!), lte(entries.date, days.at(-1)!), isNull(entries.helpFacilityId),
      )).all().map(row => row.id))
  const result: PlannedDay[] = []
  for (const employee of people) {
    for (const date of days) {
      const day = byCell.get(cellKey(employee.id, date)) ?? []
      const others = day.filter(entry => !generated.has(entry.id))
      const skipOf = (list: EntryDto[]) => trainingSkipReason({
        date, info: employee.info, entries: list.map(entry => (closureDays.has(entry.id) ? { ...entry, closureDay: true } : entry)),
        span: { start: event.start, end: event.end },
        bookedMaternity: maternity.has(cellKey(employee.id, date)),
      })
        ?? (removed.has(cellKey(employee.id, date)) ? 'removed' : null)
      let skip = skipOf(others)
      // On a Schließtag a Fortbildung entered by hand like the appointment's becomes its own (no second one).
      const handMade = skip === 'training' && others.some(entry => closureDays.has(entry.id))
        ? others.find(entry => !linked.has(entry.id)
          && courseToTakeOver(entry, event, others.some(other => ownClosureDays.has(other.id))))
        : undefined
      const adopt = handMade && skipOf(others.filter(entry => entry !== handMade)) === null ? handMade : null
      if (adopt !== null) skip = null
      result.push({ employee, date, skip, others, hasOwn: others.length < day.length, adopt })
    }
  }
  return result
}

/**
 * A Fortbildung entered by hand (on a Schließtag, not made from any appointment, own plan) the appointment takes over:
 * one with its time (von–bis). On a Schließtag of the appointment's own Schließzeit (`ownClosureDay`, the Pflichttermin
 * of the closure, user decision 2026-12-14) that is enough – the appointment's break and „volle Dauer“ then apply, as
 * for every participant, and a note stays (takeOverCourse). On another Schließtag the course must be just like the
 * appointment's: the same break and „volle Dauer“ and no note.
 */
function courseToTakeOver(entry: EntryDto, event: TrainingEvent, ownClosureDay: boolean): boolean {
  const sameTime = isTimedTraining(entry) && entry.start === event.start && entry.end === event.end
    && !entry.homeOffice && entry.groupId === null && entry.helpFacilityId === null
  return sameTime && (ownClosureDay || (entry.breakStart === event.trainingBreakStart && entry.breakEnd === event.trainingBreakEnd
    && (entry.fullCredit ?? false) === event.trainingFullCredit && entry.note === null))
}

/**
 * Makes the day's course (PlannedDay.adopt) the appointment's own: linked to it and noted as given, with the
 * appointment's break and „volle Dauer“; its note stays. A course that changes (break, „volle Dauer“) is written through
 * `write` (logged like a plan change); one that only gets its link leaves the cell as it is (nothing to log or ask).
 */
function takeOverCourse(
  tx: Db, event: TrainingEvent, day: PlannedDay & { adopt: EntryDto }, actorId: number | null, now: string,
  write: (cell: { employeeId: number; date: IsoDate }, change: () => void) => void,
): void {
  const course = day.adopt
  const values = { breakStart: event.trainingBreakStart, breakEnd: event.trainingBreakEnd, fullCredit: event.trainingFullCredit }
  const changes = course.breakStart !== values.breakStart || course.breakEnd !== values.breakEnd || (course.fullCredit ?? false) !== values.fullCredit
  const link = () => tx.update(entries)
    .set({ calendarEventId: event.id, ...(changes ? { ...values, updatedAt: now, updatedBy: actorId } : {}) })
    .where(eq(entries.id, course.id)).run()
  if (changes) write({ employeeId: day.employee.id, date: day.date }, link)
  else link()
  tx.insert(eventTrainingDays).values({ eventId: event.id, employeeId: day.employee.id, date: day.date }).onConflictDoNothing().run()
}

const emptyResult = (): EventTrainingResultDto => ({ added: 0, changed: 0, removed: 0, skipped: [], daysOff: [] })

/** Adds the day to the person's group of the list (one line per person and reason). */
function addDay<T extends { employeeId: number; name: string; dates: IsoDate[] }>(
  list: T[], match: (item: T) => boolean, make: () => T, date: IsoDate,
): void {
  const group = list.find(match)
  if (group) group.dates.push(date)
  else list.push({ ...make(), dates: [date] })
}

export interface TrainingSyncOptions {
  /** Before deleting the appointment: its entries from today on go (the past ones stay, as entered by hand). */
  removeAll?: boolean
  now?: Date
  /** The Berlin date (default: now's). */
  today?: IsoDate
  /**
   * Creating the appointment, or switching „im Dienstplan eintragen“ on for one that never planned any
   * (neverPlannedTraining): its days before today get their entries too (saving again never touches them).
   */
  pastToo?: boolean
  /** Days removed by hand to give back („wieder eintragen“; only from today on). */
  restore?: readonly { employeeId: number; date: IsoDate }[]
  /** Told every cell written (added, changed or removed): to ask before a released month is changed. */
  onWrite?: (cell: { employeeId: number; date: IsoDate }) => void
}

/**
 * Brings the appointment's Fortbildung entries from today on in line with it (call in the transaction that saved it;
 * `pastToo` when it was just created or first switched on): adds the missing, changes those whose time, break or „volle Dauer“ differ,
 * removes those of days or people no longer meant (also all of them once „im Dienstplan eintragen“ or „Pflichttermin“ is
 * off, or with `removeAll` before deleting it), leaves out days removed by hand (unless `restore` gives them back). Each
 * written cell is logged like a plan edit by `actor`. Returns what changed, the skipped days (health reasons only for
 * a viewer of sicknesses) and – without „Ganze Dauer“ – the days off it went on, or null when the appointment plans
 * nothing and had nothing to remove.
 */
export function syncEventTraining(
  tx: Db, actor: SessionUser, facilityId: number, eventId: number, options: TrainingSyncOptions = {},
): EventTrainingResultDto | null {
  const row = tx.select(columns).from(calendarEvents).where(and(eq(calendarEvents.id, eventId), eq(calendarEvents.facilityId, facilityId))).get()
  if (!row) return null
  const event = withLists(tx, [row])[0]!
  const codeId = trainingCodeId(tx)
  const now = (options.now ?? new Date()).toISOString()
  const from = options.pastToo ? null : options.today ?? todayIso(options.now)
  const inRange = (date: IsoDate) => from === null || date >= from
  const forgetDay = (employeeId: number, date: IsoDate) => tx.delete(eventTrainingDays).where(and(
    eq(eventTrainingDays.eventId, eventId), eq(eventTrainingDays.employeeId, employeeId), eq(eventTrainingDays.date, date),
  )).run()
  for (const day of options.restore ?? []) if (inRange(day.date)) forgetDay(day.employeeId, day.date)

  const wanted = !options.removeAll && plansTraining(event) && codeId !== null
  const existing = tx.select().from(entries).where(eq(entries.calendarEventId, eventId)).all().filter(entry => inRange(entry.date))
  const noted = notedDays(tx, eventId).filter(day => inRange(day.date))
  if (!wanted && existing.length === 0) {
    for (const day of noted) forgetDay(day.employeeId, day.date)
    return null
  }

  const names = groupNames(tx, facilityId)
  const maySeeSickness = can(actor.permissions, 'employees.sickness')
  const result = emptyResult()
  const desired = new Map<string, PlannedDay>()
  /** Every participant's day in range, whatever keeps it free: a day removed by hand stays noted while it is meant. */
  const meant = new Set<string>()
  if (wanted) {
    const days = plannedDays(tx, event as TrainingEvent & { start: Minutes; end: Minutes }, loadEmployees(tx, facilityId), { from }, removedByHand(tx, eventId))
    for (const day of days) {
      const key = cellKey(day.employee.id, day.date)
      meant.add(key)
      if (day.skip === null) {
        desired.set(key, day)
        // A day off of the person (target 0, e.g. a part-timer's free day or a Saturday): without „Ganze Dauer“ it credits nothing.
        if (!event.trainingFullCredit && dailyTarget(day.employee.info, day.date) === 0) {
          addDay(result.daysOff, item => item.employeeId === day.employee.id, () => ({ employeeId: day.employee.id, name: day.employee.name, dates: [] }), day.date)
        }
        continue
      }
      const reason = visibleSkipReason(day.skip, maySeeSickness)
      addDay(
        result.skipped, item => item.employeeId === day.employee.id && item.reason === reason,
        () => ({ employeeId: day.employee.id, name: day.employee.name, reason, dates: [] }), day.date,
      )
    }
  }
  /** Writes one cell and logs it as the plan's change (a released month gets it in its change log). */
  const write = (cell: { employeeId: number; date: IsoDate }, change: () => void) => {
    const before = describeCellAt(tx, cell, names)
    change()
    logChange(tx, { facilityId, ...cell, field: 'entry', before, after: describeCellAt(tx, cell, names), actorId: actor.id, now })
    options.onWrite?.(cell)
  }
  // What the appointment decides of its entries. They get no note (the plan cells are seen by the whole staff, the
  // appointment itself only by its audience; its title stays there) – a course taken over keeps its own (takeOverCourse).
  const values = {
    start: event.start, end: event.end, breakStart: event.trainingBreakStart, breakEnd: event.trainingBreakEnd,
    fullCredit: event.trainingFullCredit,
  }
  const kept = new Set<string>()
  for (const entry of existing) {
    const key = cellKey(entry.employeeId, entry.date)
    const cell = { employeeId: entry.employeeId, date: entry.date }
    if (desired.has(key) && !kept.has(key)) {
      kept.add(key)
      const same = entry.absenceCodeId === codeId && entry.start === values.start && entry.end === values.end
        && entry.breakStart === values.breakStart && entry.breakEnd === values.breakEnd && entry.fullCredit === values.fullCredit
      if (same) continue
      write(cell, () => tx.update(entries).set({ ...values, absenceCodeId: codeId, updatedAt: now, updatedBy: actor.id }).where(eq(entries.id, entry.id)).run())
      result.changed += 1
      continue
    }
    write(cell, () => tx.delete(entries).where(eq(entries.id, entry.id)).run())
    if (!kept.has(key)) forgetDay(entry.employeeId, entry.date)
    result.removed += 1
  }
  for (const [key, day] of desired) {
    if (kept.has(key)) continue
    if (day.adopt !== null) {
      takeOverCourse(tx, event, { ...day, adopt: day.adopt }, actor.id, now, write)
      result.added += 1
      continue
    }
    write({ employeeId: day.employee.id, date: day.date }, () => tx.insert(entries).values({
      ...values, note: null, employeeId: day.employee.id, date: day.date, kind: 'code', shiftTemplateId: null, absenceCodeId: codeId,
      countsAsStaff: true, helpFacilityId: null, groupId: null, homeOffice: false, closureId: null, calendarEventId: event.id,
      updatedAt: now, updatedBy: actor.id,
    }).run())
    tx.insert(eventTrainingDays).values({ eventId: event.id, employeeId: day.employee.id, date: day.date }).onConflictDoNothing().run()
    result.added += 1
  }
  // Noted days no longer meant (another day, a person no longer taking part, „im Dienstplan eintragen“ off) are forgotten.
  for (const day of noted) if (!meant.has(cellKey(day.employeeId, day.date))) forgetDay(day.employeeId, day.date)
  for (const item of [...result.skipped, ...result.daysOff]) item.dates.sort()
  return result
}

/**
 * Takes over the Fortbildungen entered by hand on a Schließtag from `today` on that the facility's appointments would
 * take over when saved (PlannedDay.adopt, takeOverCourse); nothing else of the appointments changes. A cell that changes
 * is logged as by the app itself (actor none). Returns how many were taken over (closureTrainingHeal.ts).
 */
export function linkHandTraining(tx: Db, facilityId: number, today: IsoDate, now: Date = new Date()): number {
  const rows = tx.select(columns).from(calendarEvents).where(and(
    eq(calendarEvents.facilityId, facilityId), eq(calendarEvents.planTraining, true),
    gte(sql`coalesce(${calendarEvents.endDate}, ${calendarEvents.date})`, today),
  )).all()
  const events = withLists(tx, rows).filter(plansTraining)
  if (events.length === 0 || trainingCodeId(tx) === null) return 0
  const staff = loadEmployees(tx, facilityId)
  const names = groupNames(tx, facilityId)
  const stamp = now.toISOString()
  const write = (cell: { employeeId: number; date: IsoDate }, change: () => void) => {
    const before = describeCellAt(tx, cell, names)
    change()
    logChange(tx, { facilityId, ...cell, field: 'entry', before, after: describeCellAt(tx, cell, names), actorId: null, now: stamp })
  }
  let linked = 0
  for (const event of events) {
    for (const day of plannedDays(tx, event, staff, { from: today }, removedByHand(tx, event.id))) {
      if (day.adopt === null) continue
      takeOverCourse(tx, event, { ...day, adopt: day.adopt }, null, stamp, write)
      linked += 1
    }
  }
  return linked
}

/**
 * „Teilnahme bestätigen“ (eventRequirements.ts, in its transaction): the people marked as not attended lose the
 * Fortbildung entries made from the appointment – on every day, also before today and in a released month (logged as
 * plan changes of `actor`); nobody gets one. Returns what was removed, or null when the appointment has nothing there.
 */
export function removeTrainingOf(
  tx: Db, actor: SessionUser, facilityId: number, eventId: number, employeeIds: readonly number[], now: Date = new Date(),
): EventTrainingResultDto | null {
  const linked = tx.select().from(entries).where(eq(entries.calendarEventId, eventId)).all()
  if (linked.length === 0) return null
  const result = emptyResult()
  const gone = linked.filter(entry => employeeIds.includes(entry.employeeId))
  if (gone.length === 0) return result
  const names = groupNames(tx, facilityId)
  const stamp = now.toISOString()
  for (const entry of gone) {
    const cell = { employeeId: entry.employeeId, date: entry.date }
    const before = describeCellAt(tx, cell, names)
    tx.delete(entries).where(eq(entries.id, entry.id)).run()
    logChange(tx, { facilityId, ...cell, field: 'entry', before, after: describeCellAt(tx, cell, names), actorId: actor.id, now: stamp })
    result.removed += 1
  }
  tx.delete(eventTrainingDays).where(and(eq(eventTrainingDays.eventId, eventId), inArray(eventTrainingDays.employeeId, [...employeeIds]))).run()
  return result
}

/**
 * Whether the appointment never put a Fortbildung into the plan: no entry made from it and no day noted. Switching „im
 * Dienstplan eintragen“ on for such an appointment is like creating it – its days before today get their entries too.
 */
export function neverPlannedTraining(db: Db, eventId: number): boolean {
  return !hasTrainingEntries(db, eventId)
    && db.select({ eventId: eventTrainingDays.eventId }).from(eventTrainingDays).where(eq(eventTrainingDays.eventId, eventId)).limit(1).get() === undefined
}

/** Whether the appointment has Fortbildung entries in the plan (from `from` on, when given). */
export function hasTrainingEntries(db: Db, eventId: number, from?: IsoDate): boolean {
  return db.select({ id: entries.id }).from(entries)
    .where(and(eq(entries.calendarEventId, eventId), from === undefined ? undefined : gte(entries.date, from))).limit(1).get() !== undefined
}

/**
 * The days of each person with a Fortbildung entry made from the appointment, and everyone the appointment ever gave
 * one (also removed by hand): the people „Teilnahme bestätigen“ lists beside the intended ones, as the plan's record.
 * `removed`: those whose every such day is gone from the plan again (removed by hand) – the roster leaves them unticked.
 */
export function trainingRecord(db: Db, eventId: number): { dates: Map<number, IsoDate[]>; people: Set<number>; removed: Set<number> } {
  const dates = new Map<number, IsoDate[]>()
  for (const row of db.select({ employeeId: entries.employeeId, date: entries.date }).from(entries).where(eq(entries.calendarEventId, eventId)).all()) {
    dates.set(row.employeeId, [...(dates.get(row.employeeId) ?? []), row.date].sort())
  }
  const noted = new Set(notedDays(db, eventId).map(row => row.employeeId))
  const people = new Set([...dates.keys(), ...noted])
  return { dates, people, removed: new Set([...noted].filter(employeeId => !dates.has(employeeId))) }
}

/**
 * The appointment dialog's „von Hand entfernt“: days from today on the appointment gave a Fortbildung that is gone from
 * the plan again (removed by hand; a day with a Fortbildung entered by hand instead is not listed), by day and name.
 */
export function removedTrainingDays(db: Db, eventId: number, today: IsoDate = todayIso()): EventTrainingRemovedDayDto[] {
  const removed = removedByHand(db, eventId)
  if (removed.size === 0) return []
  const rows = db.select({ employeeId: eventTrainingDays.employeeId, date: eventTrainingDays.date, name: employees.name })
    .from(eventTrainingDays).innerJoin(employees, eq(employees.id, eventTrainingDays.employeeId))
    .where(and(eq(eventTrainingDays.eventId, eventId), gte(eventTrainingDays.date, today))).all()
    .filter(row => removed.has(cellKey(row.employeeId, row.date)))
  if (rows.length === 0) return []
  const codeId = trainingCodeId(db)
  const handTraining = new Set(db.select({ employeeId: entries.employeeId, date: entries.date }).from(entries).where(and(
    inArray(entries.employeeId, [...new Set(rows.map(row => row.employeeId))]), gte(entries.date, today),
    codeId === null ? sql`0` : eq(entries.absenceCodeId, codeId),
  )).all().map(row => cellKey(row.employeeId, row.date)))
  return rows.filter(row => !handTraining.has(cellKey(row.employeeId, row.date)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'de'))
}

/**
 * The plan's hint „Fortbildung nicht eingetragen“ for the days of from–to from today on: a participant of an appointment
 * with „im Dienstplan eintragen“ whose day has no Fortbildung because an entry lies in its time (trainingSkipReason
 * 'conflict'). Gone once the day has a Fortbildung (made from it or by hand) or the entry in the way is moved; never for a
 * day removed by hand. Names neither the appointment nor its title (the plan's editors may be outside its audience), only
 * its time. Days before today are left alone: saving the appointment no longer changes them.
 */
export function trainingConflictWarnings(db: Db, facilityId: number, from: IsoDate, to: IsoDate, today: IsoDate = todayIso()): Warning[] {
  const first = from > today ? from : today
  if (first > to) return []
  const rows = db.select(columns).from(calendarEvents).where(and(
    eq(calendarEvents.facilityId, facilityId), eq(calendarEvents.planTraining, true), lte(calendarEvents.date, to),
    gte(sql`coalesce(${calendarEvents.endDate}, ${calendarEvents.date})`, first),
  )).all()
  const events = withLists(db, rows).filter(plansTraining)
  if (events.length === 0) return []
  const staff = loadEmployees(db, facilityId)
  return events.flatMap(event => plannedDays(db, event, staff, { from: first, to }, removedByHand(db, event.id))
    .filter(day => day.skip === 'conflict' && !day.hasOwn)
    .map((day): Warning => ({ type: 'training_conflict', date: day.date, employeeId: day.employee.id, start: event.start, end: event.end })))
}
