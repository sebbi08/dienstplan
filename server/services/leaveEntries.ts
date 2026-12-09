import { and, eq, gte, inArray, isNotNull, isNull, lte } from 'drizzle-orm'
import { dateRange } from '../../shared/domain/dates'
import { checkedSpecialLeaveReason, type SpecialLeaveReason } from '../../shared/domain/specialLeave'
import { employmentStart } from '../../shared/domain/targets'
import type { IsoDate } from '../../shared/domain/types'
import type {
  AbsenceEntryKind, EntryDto, LeaveEditResultDto, LeaveEntryResultDto, LeaveRemovalResultDto, SessionUser,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import { absenceCodes, entries } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { deleteEntry } from './entries'
import { bookLeaveDays, planLeaveBooking } from './leaveRequests'
import { loadClosures, loadEmployee, type EmployeeRecord } from './queries'

/** A range covers at most this many days (as a leave request). */
const MAX_RANGE_DAYS = 366

/** Fortbildung and Schule: no leave; entered as whole days without time, crediting the daily target. */
export function isDayAbsenceKind(kind: AbsenceEntryKind): kind is 'training' | 'school' {
  return kind === 'training' || kind === 'school'
}

/** What „Abwesenheit eintragen“ (and „Bearbeiten“, for the new period) is asked to write. */
export interface LeaveEntryInput {
  from: IsoDate; to: IsoDate; kind: AbsenceEntryKind; overwrite: boolean
  /** Sonderurlaub: the reason (checked like in the plan; ignored for the other kinds). */
  specialLeaveReason?: string | null; specialLeaveText?: string | null
}

/** A period as the list shows it (`timed`: Fortbildung/Schule listed with a time). */
export interface ListedPeriod { from: IsoDate; to: IsoDate; kind: AbsenceEntryKind; timed?: boolean }

type CheckedReason = { reason: SpecialLeaveReason | null; text: string | null } | null

/**
 * „Abwesenheit eintragen“, „Bearbeiten“ and „Entfernen“ edit the plan of an employee of the facility (the route checks
 * plan.edit): 404 employee_not_found for anyone else. Not for the own employee (they request leave), except for the
 * Träger, who edits the own plan row too (403 own_leave_entry).
 */
function requireEmployee(db: Db, actor: SessionUser, facilityId: number, employeeId: number): EmployeeRecord {
  const employee = loadEmployee(db, employeeId)
  if (!employee || employee.facilityId !== facilityId) throw new ServiceError(404, 'employee_not_found')
  if (actor.employeeId === employeeId && actor.role !== 'provider') throw new ServiceError(403, 'own_leave_entry')
  return employee
}

function checkRange(from: IsoDate, to: IsoDate): void {
  if (to < from || dateRange(from, to).length > MAX_RANGE_DAYS) throw new ServiceError(400, 'invalid_range')
}

/** The checks before writing a period: the range, the Sonderurlaub reason, not before the employment. */
function checkedInput(employee: EmployeeRecord, input: LeaveEntryInput): CheckedReason {
  checkRange(input.from, input.to)
  const reason = input.kind === 'special_leave' ? checkedSpecialLeaveReason(input.specialLeaveReason, input.specialLeaveText) : null
  if (reason && 'error' in reason) throw new ServiceError(400, reason.error)
  const start = employmentStart(employee.info)
  if (start === null || input.from < start) throw new ServiceError(400, 'leave_before_employment')
  return reason
}

/** The ids of the employee's entries an appointment made (Fortbildung from a Pflichttermin) between from and to. */
function appointmentEntryIds(db: Db, employeeId: number, from: IsoDate, to: IsoDate): Set<number> {
  return new Set(db.select({ id: entries.id }).from(entries).where(and(
    eq(entries.employeeId, employeeId), isNotNull(entries.calendarEventId), gte(entries.date, from), lte(entries.date, to),
  )).all().map(row => row.id))
}

/**
 * Books the period (planLeaveBooking, bookLeaveDays) inside the caller's transaction: 400 no_leave_days without a
 * working day, 409 cells_occupied when duties would be replaced without `overwrite` (the caller's transaction then
 * writes nothing). Fortbildung and Schule keep the entries of the same code the dialog never touches as another
 * absence: an appointment's Fortbildung, and one with a time or „Ganze Dauer anrechnen“ (plan cell features).
 * `keepTimed` („Bearbeiten“): an entry of the same code with a time (e.g. ÜF 13–17 set in the plan) counts as booked,
 * so its day stays as it is instead of becoming a whole day. Answers the result and the days written.
 */
function book(
  db: Db, actor: SessionUser, facilityId: number, employee: EmployeeRecord, input: LeaveEntryInput, reason: CheckedReason,
  now: Date, keepTimed = false,
): { result: LeaveEntryResultDto; days: IsoDate[] } {
  const linked = isDayAbsenceKind(input.kind) ? appointmentEntryIds(db, employee.id, input.from, input.to) : new Set<number>()
  const keeps = (entry: EntryDto) => isDayAbsenceKind(input.kind) && entry.codeKey === input.kind
    && (linked.has(entry.id) || entry.start !== null || entry.fullCredit === true)
  const isBooked = (entry: EntryDto) => keepTimed && entry.codeKey === input.kind && entry.start !== null
  const booking = planLeaveBooking(db, employee, loadClosures(db, facilityId), input.from, input.to, input.kind, keeps, isBooked)
  if (booking.requested.length === 0) throw new ServiceError(400, 'no_leave_days')
  if (booking.occupiedDays > 0 && !input.overwrite) {
    throw new ServiceError(409, 'cells_occupied', { days: booking.occupiedDays, entries: booking.occupiedByOtherEntries })
  }
  bookLeaveDays(db, actor, facilityId, employee.id, booking.days, input.kind, now,
    reason ? { specialLeaveReason: reason.reason, specialLeaveText: reason.text } : {})
  const reasonUpdated = reason && (reason.reason !== null || reason.text !== null)
    ? updateSpecialLeaveReason(db, employee.id, booking.requested.filter(date => !booking.days.includes(date)), reason)
    : 0
  return {
    result: { booked: booking.days.length, keptAbsences: booking.keptAbsences, ...(reasonUpdated ? { reasonUpdated } : {}) },
    days: booking.days,
  }
}

/**
 * Enters Urlaub, Sonderurlaub, Überstundenfrei, Fortbildung or Schule for an employee between from and to, also for
 * past days (from the first weekly hours on: 400 leave_before_employment), as approving a leave request does
 * (planLeaveBooking): only the person's working days outside closures (400 no_leave_days when the range has none),
 * other full-day absences kept, days with the same entry left as they are. Duties on the days need `overwrite` (409
 * cells_occupied with the number of days, nothing written). Written like any plan edit (change log of released months).
 * Fortbildung and Schule are whole days without time (they credit the daily target and take no leave days); they never
 * touch an appointment's Fortbildung or one with a time (see book) and are „von Hand eingetragen“ (no appointment).
 * Sonderurlaub with a reason also gives that reason to the days of the range that already hold Sonderurlaub
 * (`reasonUpdated`).
 */
export function enterLeave(
  db: Db, actor: SessionUser, facilityId: number, employeeId: number, input: LeaveEntryInput, now: Date = new Date(),
): LeaveEntryResultDto {
  const employee = requireEmployee(db, actor, facilityId, employeeId)
  const reason = checkedInput(employee, input)
  return db.transaction(tx => book(tx, actor, facilityId, employee, input, reason, now).result)
}

/**
 * Re-entering a period that already holds Sonderurlaub with a reason gives its days that reason (the plan's own
 * Sonderurlaub entries, not a closure's); answers the number of days changed. Not part of the plan's change log: the
 * plan shows only „Sonderurlaub“.
 */
function updateSpecialLeaveReason(
  db: Db, employeeId: number, dates: IsoDate[], reason: { reason: string | null; text: string | null },
): number {
  if (dates.length === 0) return 0
  const ids = db.select({ id: entries.id, date: entries.date })
    .from(entries).innerJoin(absenceCodes, eq(entries.absenceCodeId, absenceCodes.id))
    .where(and(
      eq(entries.employeeId, employeeId), eq(absenceCodes.key, 'special_leave'), isNull(entries.helpFacilityId),
      isNull(entries.closureId), inArray(entries.date, dates),
    )).all()
  if (ids.length === 0) return 0
  db.update(entries).set({ specialLeaveReason: reason.reason, specialLeaveText: reason.text })
    .where(inArray(entries.id, ids.map(row => row.id))).run()
  return new Set(ids.map(row => row.date)).size
}

/**
 * The employee's entries of the period's kind between its from and to, split into the own ones the list's period stands
 * for (`own`) and the closure's (`closure`). Never the own ones: an appointment's Fortbildung; for Fortbildung and
 * Schule the ones with a time or „Ganze Dauer anrechnen“ unless the period is listed as such (`timed`), and the others
 * then.
 */
function periodRows(db: Db, employeeId: number, period: ListedPeriod) {
  const rows = db.select({
    id: entries.id, date: entries.date, closureId: entries.closureId, eventId: entries.calendarEventId,
    start: entries.start, fullCredit: entries.fullCredit,
  })
    .from(entries).innerJoin(absenceCodes, eq(entries.absenceCodeId, absenceCodes.id))
    .where(and(
      eq(entries.employeeId, employeeId), eq(absenceCodes.key, period.kind), isNull(entries.helpFacilityId),
      gte(entries.date, period.from), lte(entries.date, period.to),
    )).all()
  const timedMatches = (row: (typeof rows)[number]) =>
    !isDayAbsenceKind(period.kind) || (row.start !== null || row.fullCredit) === (period.timed === true)
  return {
    own: rows.filter(row => row.closureId === null && row.eventId === null && timedMatches(row)),
    closure: rows.filter(row => row.closureId !== null),
  }
}

const daysOf = (rows: { date: IsoDate }[]) => new Set(rows.map(row => row.date)).size

/**
 * Removes the employee's entries of that kind between from and to (days with them become free), nothing else: duties
 * and other absences stay, and so does the leave a closure booked (counted as keptClosureDays) and an appointment's
 * Fortbildung (changed in the appointment). Fortbildung and Schule: only the entries with a time when the period is
 * listed as such (`timed`), else only the others. Each deletion is a plan edit (deleteEntry: logged in released months).
 */
export function removeLeave(
  db: Db, actor: SessionUser, facilityId: number, employeeId: number, input: ListedPeriod, now: Date = new Date(),
): LeaveRemovalResultDto {
  requireEmployee(db, actor, facilityId, employeeId)
  checkRange(input.from, input.to)
  const { own, closure } = periodRows(db, employeeId, input)
  db.transaction((tx) => {
    for (const row of own) deleteEntry(tx, actor, facilityId, row.id, now)
  })
  return { removed: daysOf(own), keptClosureDays: daysOf(closure) }
}

/**
 * „Bearbeiten“ of a listed period (`old`, never one with a time: the list offers no „Bearbeiten“ there): in one
 * transaction the old period's days that are not part of the new one with the same kind are removed exactly as
 * „Entfernen“ removes them (closure bookings and an appointment's Fortbildung stay), then the new period is entered
 * exactly as „Abwesenheit eintragen“ enters it (the kind may change). An entry with a time inside the new period (e.g.
 * ÜF 13–17 set in the plan) is never touched by the change itself: with the same kind its day counts as booked, with
 * another kind it counts as an entry to replace and is asked about (409 cells_occupied). Any refusal – 400
 * no_leave_days, 409 cells_occupied without `overwrite`, a closure-only leave check … – leaves the old period as it
 * was. The change log of released months shows the removal and the booking like „Entfernen“ and „Eintragen“ one after
 * the other. `freed`: the old days that are empty afterwards.
 */
export function replaceLeave(
  db: Db, actor: SessionUser, facilityId: number, employeeId: number,
  input: LeaveEntryInput & { old: ListedPeriod }, now: Date = new Date(),
): LeaveEditResultDto {
  const employee = requireEmployee(db, actor, facilityId, employeeId)
  checkRange(input.old.from, input.old.to)
  const reason = checkedInput(employee, input)
  const old = { from: input.old.from, to: input.old.to, kind: input.old.kind }
  return db.transaction((tx) => {
    const stays = (row: { date: IsoDate; start: number | null }) => input.from <= row.date && row.date <= input.to
      && (old.kind === input.kind || row.start !== null)
    const gone = periodRows(tx, employeeId, old).own.filter(row => !stays(row))
    for (const row of gone) deleteEntry(tx, actor, facilityId, row.id, now)
    const { result, days } = book(tx, actor, facilityId, employee, input, reason, now, true)
    const written = new Set(days)
    return { ...result, freed: new Set(gone.map(row => row.date).filter(date => !written.has(date))).size }
  })
}
