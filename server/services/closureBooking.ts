import { and, eq, isNull } from 'drizzle-orm'
import { closureAppliesTo } from '../../shared/domain/closureOnlyLeave'
import { describeCellDetailed } from '../../shared/domain/describe'
import { parseIsoDate } from '../../shared/domain/dates'
import { leaveAccount, leaveDaysThatFit, type HalfOnEves, type LeaveEntitlement } from '../../shared/domain/leave'
import { employmentStart, isLeaveWorkday, type EmploymentInfo } from '../../shared/domain/targets'
import type { CodeKey, IsoDate } from '../../shared/domain/types'
import type { ClosureDto, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import { absenceCodes, closures, employees, entries } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { logChange } from './changeLog'
import { yearEntitlement } from './leave'
import { bookedMaternityDates } from './maternity'
import { closureOn, loadClosures, loadEmployee, loadEntries, type EmployeeRecord } from './queries'

// How a closure becomes entries of one person (shared by closures.ts and the help-out paths in entries.ts / revert.ts).

export function closureCodeId(db: Db, key: 'vacation' | 'closure_day'): number {
  const code = db.select().from(absenceCodes).where(eq(absenceCodes.key, key)).get()
  if (!code) throw new ServiceError(500, 'code_not_found')
  return code.id
}

/** True when the person started during that year (not on 1 January); such joiners never go below zero leave by closures. */
function joinedDuring(info: EmploymentInfo, year: number): boolean {
  const start = employmentStart(info)
  return start !== null && parseIsoDate(start).year === year && start > `${year}-01-01`
}

/**
 * What splitting a person's closure days needs: a stored employee (splitLeave), or the typed values of one not created
 * yet (the closure leave preview, closurePreview.ts), so both follow the one rule.
 */
export interface LeaveSplitPerson {
  info: EmploymentInfo
  halfLeaveOnEves: HalfOnEves
  /** The entitlement of a year (asked only for the year the person joined in); null = none recorded, no limit. */
  entitlement: (year: number) => LeaveEntitlement | null
  /** The person's other leave days of the year: their leave entries not among the days being booked. */
  otherLeave: (year: number, booking: ReadonlySet<IsoDate>) => IsoDate[]
}

/**
 * Splits one person's closure days into leave days and closure days. Normally all are leave (staff may go
 * below zero). Someone who joined during that year only gets as many leave days as they have left (in date order,
 * skipping a day that no longer fits); the rest become closure days (credited like leave, no leave used). Without a
 * recorded entitlement nothing is limited.
 */
export function splitLeaveOf(person: LeaveSplitPerson, dates: IsoDate[]): { vacation: IsoDate[]; closureDays: IsoDate[] } {
  const vacation: IsoDate[] = []
  const closureDays: IsoDate[] = []
  const byYear = Map.groupBy(dates, date => parseIsoDate(date).year)
  for (const [year, yearDates] of byYear) {
    const entitlement = joinedDuring(person.info, year) ? person.entitlement(year) : null
    if (!entitlement) {
      vacation.push(...yearDates)
      continue
    }
    const otherLeave = person.otherLeave(year, new Set(yearDates))
    const available = leaveAccount(
      entitlement, otherLeave, year, `${year}-01-01`, date => isLeaveWorkday(person.info, date), person.halfLeaveOnEves,
    ).available
    // 24 and 31 December may use only half a day each (facility setting): a whole day that no longer fits becomes a
    // closure day, and a later half day still takes the half day left (as rebookHomeClosure does day by day).
    const fitting = new Set(leaveDaysThatFit(yearDates, available, person.halfLeaveOnEves))
    for (const date of yearDates) (fitting.has(date) ? vacation : closureDays).push(date)
  }
  return { vacation, closureDays }
}

/** splitLeaveOf for a stored employee: the entitlement as recorded, the other leave from their entries. */
export function splitLeave(db: Db, employee: EmployeeRecord, dates: IsoDate[]): { vacation: IsoDate[]; closureDays: IsoDate[] } {
  return splitLeaveOf({
    info: employee.info,
    halfLeaveOnEves: employee.halfLeaveOnEves,
    entitlement: year => yearEntitlement(db, employee, year),
    otherLeave: (year, booking) => loadEntries(db, { employeeId: employee.id, from: `${year}-01-01`, to: `${year}-12-31`, codeKey: 'vacation' })
      .map(entry => entry.date).filter(date => !booking.has(date)),
  }, dates)
}

/**
 * The home facility's closure that books the person's day as creating it would have: one covering the day that frees
 * them (closureAppliesTo: not a closure in „Schließtag“ mode in a year of „Urlaub nur an Schließtagen“), only on a
 * working day (isLeaveWorkday: like a day holding „Krank“, a day of Langzeitkrank or Kur/Reha gets none), not on a day
 * of a Mutterschutz booked in the plan (as bookClosure: no long absence of any kind gets one) and only since the person
 * belongs to the facility (facilitySince). Null otherwise.
 */
export function bookingClosureOn(db: Db, employee: EmployeeRecord, date: IsoDate): ClosureDto | null {
  const closure = closureOn(loadClosures(db, employee.facilityId), date)
  if (!closure || !closureAppliesTo(employee, closure.mode, date) || !isLeaveWorkday(employee.info, date)) return null
  if ((bookedMaternityDates(db, [employee.id]).get(employee.id) ?? []).includes(date)) return null
  const since = db.select({ since: employees.facilitySince }).from(employees).where(eq(employees.id, employee.id)).get()?.since
  return since != null && date < since ? null : closure
}

/**
 * A help-out day that became empty again (the other plan cleared, deleted or discarded it) gets back the home
 * facility's closure covering it, booked as creating the closure would have (bookingClosureOn): as leave or (for a
 * joiner without leave left) a closure day. Logged in the home facility.
 * Does nothing when the day is not empty or no home closure covers it.
 */
export function rebookHomeClosure(db: Db, actor: SessionUser, employeeId: number, date: IsoDate, now: string): void {
  const occupied = db.select({ id: entries.id }).from(entries)
    .where(and(eq(entries.employeeId, employeeId), eq(entries.date, date))).limit(1).get()
  if (occupied) return
  const employee = loadEmployee(db, employeeId)
  if (!employee) return
  const closure = bookingClosureOn(db, employee, date)
  if (!closure) return
  const asLeave = closure.mode === 'vacation' && splitLeave(db, employee, [date]).vacation.length > 0
  db.insert(entries).values({
    employeeId, date, kind: 'code', shiftTemplateId: null, absenceCodeId: closureCodeId(db, asLeave ? 'vacation' : 'closure_day'),
    start: null, end: null, breakStart: null, breakEnd: null, countsAsStaff: true, note: null,
    helpFacilityId: null, closureId: closure.id, updatedAt: now, updatedBy: actor.id,
  }).run()
  logChange(db, {
    facilityId: employee.facilityId, date, employeeId, field: 'entry', before: '—',
    after: describeCellDetailed(loadEntries(db, { employeeId, from: date, to: date })), actorId: actor.id, now,
  })
}

/** A Fortbildung with times (entered by hand or made from a Pflichttermin). */
export function isTimedTraining(entry: { kind: string; codeKey: CodeKey | null; start: number | null; end: number | null }): boolean {
  return entry.kind === 'code' && entry.codeKey === 'training' && entry.start !== null && entry.end !== null
}

/**
 * The ids of the day's bookings of a closure in „Schließtag“ mode (closures.mode 'closure_day', home entries): those a
 * Fortbildung with times goes in beside. A booking of an „Urlaub“ closure (also a joiner's day booked as Schließtag for
 * want of leave) is none of them.
 */
export function closureDayBookingIds(db: Db, employeeId: number, date: IsoDate): Set<number> {
  return new Set(db.select({ id: entries.id }).from(entries).innerJoin(closures, eq(closures.id, entries.closureId)).where(and(
    eq(closures.mode, 'closure_day'), eq(entries.employeeId, employeeId), eq(entries.date, date), isNull(entries.helpFacilityId),
  )).all().map(row => row.id))
}

/**
 * A Fortbildung with times on a Schließtag (user decision 2026-12-14): the day keeps – or gets back – the booking of the
 * home facility's closure in „Schließtag“ mode beside the course, the same shape a Pflichttermin's Fortbildung gets
 * (eventTraining.ts). Books it when that closure books the person's day (bookingClosureOn), the day holds no booking of
 * it yet and nothing but Fortbildungen with times and breaks of the own plan (a duty, a private code or another absence
 * leaves the day as it is). Not logged here: the caller logs the cell. True when booked.
 */
export function bookClosureDayBeside(db: Db, employeeId: number, date: IsoDate, actorId: number | null, now: string): boolean {
  const employee = loadEmployee(db, employeeId)
  if (!employee) return false
  const closure = bookingClosureOn(db, employee, date)
  if (!closure || closure.mode !== 'closure_day') return false
  const day = loadEntries(db, { employeeId, from: date, to: date })
  if (!day.some(isTimedTraining) || !day.every(entry => entry.helpFacilityId === null && (isTimedTraining(entry) || entry.kind === 'break'))) {
    return false
  }
  db.insert(entries).values({
    employeeId, date, kind: 'code', shiftTemplateId: null, absenceCodeId: closureCodeId(db, 'closure_day'),
    start: null, end: null, breakStart: null, breakEnd: null, countsAsStaff: true, note: null,
    helpFacilityId: null, closureId: closure.id, updatedAt: now, updatedBy: actorId,
  }).run()
  return true
}
