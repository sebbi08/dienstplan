import { and, eq, gte, inArray, isNotNull, isNull, lte } from 'drizzle-orm'
import { isTimedTraining } from '../../shared/domain/cells'
import { closureAppliesTo } from '../../shared/domain/closureOnlyLeave'
import { dateRange, daysBetween, todayIso } from '../../shared/domain/dates'
import { isHolidayIn, type HolidayRules } from '../../shared/domain/holidays'
import { countLeaveDays, countsAsLeaveDay, type HalfOnEves } from '../../shared/domain/leave'
import { PRIVATE_CODE_KEYS } from '../../shared/domain/maternity'
import { isLeaveWorkday } from '../../shared/domain/targets'
import type { CodeKey, IsoDate } from '../../shared/domain/types'
import type {
  ClosureDto, ClosureListItemDto, ClosureMode, ClosureRequirementInput, ClosureSaveDto, ClosureUpdateDto, SessionUser,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import { absenceCodes, closures, employees, entries, timeRecords } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { logChange } from './changeLog'
import { closureCodeId, splitLeave } from './closureBooking'
import {
  assertClosureRequirementRight, closureRequirements, linkedEventId, removeClosureRequirement, syncClosureRequirement, touchesRequirement,
} from './closureRequirement'
import { applyToCells, cellOwner, describeCellAt } from './entries'
import { groupNames } from './groups'
import { facilityHolidayRules } from './holidayRules'
import { halfLeaveOnEves } from './leaveCounting'
import { bookedMaternityDates } from './maternity'
import { closureColumns, loadClosures, loadEmployee, loadEmployees, loadEntries, type EmployeeRecord } from './queries'
import { deleteExpiredUnlocks } from './tabletNoLock'

export interface ClosureInput {
  startDate: IsoDate
  endDate: IsoDate
  label: string
  mode: ClosureMode
  /**
   * „Ist ein Pflichttermin“ (only in „Schließtag“ mode, closureRequirement.ts): an object makes or changes the linked
   * Termin, null removes it, left out keeps it (new dates move it, „Urlaub“ mode removes it).
   */
  requirement?: ClosureRequirementInput | null
}

/**
 * The leave days the dates use for staff working Monday to Friday: weekends and the facility's public holidays left
 * out, 24 and 31 December by the facility setting (the closures page's „Urlaubstage“, the closure leave preview).
 */
export function fiveDayWeekLeaveDays(dates: IsoDate[], rules: HolidayRules, halfOnEves: HalfOnEves): number {
  return countLeaveDays(dates.filter(date => countsAsLeaveDay(date, rules)), halfOnEves)
}

/** The facility's closures, each with the leave days it uses for staff working Monday to Friday. */
export function listClosures(db: Db, facilityId: number): ClosureListItemDto[] {
  const rules = facilityHolidayRules(db, facilityId)
  const halfOnEves = halfLeaveOnEves(db, facilityId)
  const requirements = closureRequirements(db, facilityId)
  return loadClosures(db, facilityId).map(closure => ({
    ...closure,
    requirement: requirements.get(closure.id) ?? null,
    leaveDays: closure.mode === 'vacation'
      ? fiveDayWeekLeaveDays(dateRange(closure.startDate, closure.endDate), rules, halfOnEves)
      : null,
  }))
}

interface BookingScope {
  /** Only days from then on. */
  from?: IsoDate
  /** Only the days this accepts, and only cells that are still empty (nothing is overwritten). */
  onlyEmpty?: (employeeId: number, date: IsoDate) => boolean
  /** Only the days this accepts (their cells replaced as when creating the closure). */
  only?: (employeeId: number, date: IsoDate) => boolean
}

type Cell = { employeeId: number; date: IsoDate }

/**
 * Books a closure of the facility for the given staff (all of that facility), only on each one's working days
 * (a closure never uses leave on a day off) and, with `from`, only on days from then on. Days on which someone helps
 * out in another facility are skipped (and booked when that help-out day becomes empty again, see rebookHomeClosure).
 * Someone who moved into the facility (facilitySince set) gets it only from that day on: the days before belong to the
 * other facility, so nothing there is booked or replaced. Days holding a private absence (Krank, Kind krank,
 * Mutterschutz, Beschäftigungsverbot) are skipped for everyone: no leave is used during sickness or the protection period
 * (§ 9 BUrlG, § 24 MuSchG), „abwesend“ stays the same for all four, and a closure manager without the right is neither
 * refused nor told about it. The days of a long absence Langzeitkrank or Kur/Reha are skipped the same way (sick days
 * without an entry, isLeaveWorkday); Sonstiges and a full Elternzeit have no working days anyway; every day of a
 * Mutterschutz/Beschäftigungsverbot booked in the plan is skipped even where its code is missing (bookedMaternityDates,
 * e.g. a day emptied by hand). So during a long absence of any kind no closure books anything. A closure in „Schließtag“
 * mode books nothing for someone in a year of „Urlaub nur an Schließtagen“ (closureAppliesTo: an ordinary working day for
 * them). In „Schließtag“ mode a Fortbildung made from a Pflichttermin or one with times entered by hand stays and the
 * Schließtag goes in beside it (a cell holding only such entries counts as empty), so the day is the same whichever came
 * first (eventTraining.ts, entries.ts). Returns the cells booked.
 */
function bookClosure(
  db: Db, actor: SessionUser, facilityId: number, closure: ClosureDto, staff: EmployeeRecord[], now: Date,
  { from, onlyEmpty, only }: BookingScope = {},
): Cell[] {
  const vacationCells: Cell[] = []
  const closureCells: Cell[] = []
  const movedIn = new Map(db.select({ id: employees.id, since: employees.facilitySince }).from(employees)
    .where(inArray(employees.id, staff.map(employee => employee.id))).all().map(row => [row.id, row.since]))
  const protectedCells = new Set(staff.length === 0
    ? []
    : db.select({ employeeId: entries.employeeId, date: entries.date }).from(entries)
        .innerJoin(absenceCodes, eq(entries.absenceCodeId, absenceCodes.id))
        .where(and(
          inArray(absenceCodes.key, [...PRIVATE_CODE_KEYS]), inArray(entries.employeeId, staff.map(employee => employee.id)),
          gte(entries.date, closure.startDate), lte(entries.date, closure.endDate),
        )).all().map(row => `${row.employeeId}|${row.date}`))
  for (const [employeeId, dates] of staff.length === 0 ? [] : bookedMaternityDates(db, staff.map(employee => employee.id))) {
    for (const date of dates) if (date >= closure.startDate && date <= closure.endDate) protectedCells.add(`${employeeId}|${date}`)
  }
  // „Schließtag“ mode: a Pflichttermin's Fortbildung – or one with times entered by hand – on the day stays, the
  // Schließtag is booked beside it (as when the Fortbildung comes second, eventTraining.ts, entries.ts); a cell holding
  // nothing else counts as empty.
  const keep = closure.mode === 'closure_day'
    ? trainingIdsBeside(db, staff.map(employee => employee.id), closure.startDate, closure.endDate)
    : new Set<number>()
  const onlyTermin = (employeeId: number, date: IsoDate) => keep.size > 0 && db.select({ id: entries.id }).from(entries)
    .where(and(eq(entries.employeeId, employeeId), eq(entries.date, date))).all().every(row => keep.has(row.id))
  for (const employee of staff) {
    const since = movedIn.get(employee.id) ?? null
    const free = (date: IsoDate) => onlyEmpty
      ? onlyEmpty(employee.id, date) && (cellOwner(db, employee.id, date) === null || onlyTermin(employee.id, date))
      : typeof cellOwner(db, employee.id, date) !== 'number'
    const dates = dateRange(closure.startDate, closure.endDate)
      .filter(date => closureAppliesTo(employee, closure.mode, date) && isLeaveWorkday(employee.info, date)
        && (from === undefined || date >= from) && (since === null || date >= since) && (only === undefined || only(employee.id, date))
        && !protectedCells.has(`${employee.id}|${date}`) && free(date))
    const split = closure.mode === 'vacation' ? splitLeave(db, employee, dates) : { vacation: [], closureDays: dates }
    vacationCells.push(...split.vacation.map(date => ({ employeeId: employee.id, date })))
    closureCells.push(...split.closureDays.map(date => ({ employeeId: employee.id, date })))
  }
  const options = { now, closureId: closure.id }
  if (vacationCells.length) applyToCells(db, actor, facilityId, vacationCells, 'replace', { kind: 'code', codeId: closureCodeId(db, 'vacation') }, options)
  if (closureCells.length) {
    applyToCells(db, actor, facilityId, closureCells, 'replace', { kind: 'code', codeId: closureCodeId(db, 'closure_day') }, { ...options, keep })
  }
  return [...vacationCells, ...closureCells]
}

/**
 * The ids of the people's entries a Schließtag goes in beside, from–to, home entries: the Fortbildungen made from a
 * Pflichttermin (entries.calendar_event_id) and – since 2026-12-14 – those with times entered by hand, and the separate
 * breaks („2. Pause“) of a day holding nothing but such Fortbildungen and breaks (no duty they could belong to).
 */
function trainingIdsBeside(db: Db, employeeIds: number[], from: IsoDate, to: IsoDate): Set<number> {
  if (employeeIds.length === 0) return new Set()
  const rows = db.select({
    id: entries.id, employeeId: entries.employeeId, date: entries.date, kind: entries.kind, codeKey: absenceCodes.key,
    start: entries.start, end: entries.end, calendarEventId: entries.calendarEventId, helpFacilityId: entries.helpFacilityId,
  }).from(entries).leftJoin(absenceCodes, eq(absenceCodes.id, entries.absenceCodeId)).where(and(
    inArray(entries.employeeId, employeeIds), gte(entries.date, from), lte(entries.date, to),
  )).all()
  const isKept = (row: typeof rows[number]) => row.helpFacilityId === null
    && (row.calendarEventId !== null || isTimedTraining({ ...row, codeKey: row.codeKey as CodeKey | null }))
  const keep = new Set<number>()
  for (const day of Map.groupBy(rows, row => `${row.employeeId}|${row.date}`).values()) {
    const trainings = day.filter(isKept)
    if (trainings.length === 0) continue
    for (const row of trainings) keep.add(row.id)
    const breaks = day.filter(row => row.kind === 'break' && row.helpFacilityId === null)
    if (trainings.length + breaks.length === day.length) for (const row of breaks) keep.add(row.id)
  }
  return keep
}

/** The trimmed label of a valid closure input: a label, and an end on or after the start and at most 366 days later. */
function checkedLabel(input: ClosureInput): string {
  const label = input.label.trim()
  if (!label) throw new ServiceError(400, 'label_required')
  const length = daysBetween(input.startDate, input.endDate)
  if (length < 0 || length > 366) throw new ServiceError(400, 'invalid_range')
  return label
}

/** Creates a closure of the facility and books it for the facility's staff. */
export function createClosure(
  db: Db, actor: SessionUser, facilityId: number, input: ClosureInput, now: Date = new Date(),
): ClosureSaveDto {
  const label = checkedLabel(input)
  if (touchesRequirement(null, false, input)) assertClosureRequirementRight(actor)
  return db.transaction((tx) => {
    deleteExpiredUnlocks(tx, now)
    const closure = tx.insert(closures)
      .values({ facilityId, startDate: input.startDate, endDate: input.endDate, label, mode: input.mode })
      .returning(closureColumns).get()
    bookClosure(tx, actor, facilityId, closure, loadEmployees(tx, facilityId), now)
    const planEntries = syncClosureRequirement(tx, actor, facilityId, closure, input.requirement, now)
    return { ...closure, planEntries }
  })
}

/**
 * Books all existing closures of the employee's facility for one (new) employee, so closures apply to everyone
 * regardless of when they joined. With `from` (someone moving in), only closure days from then on are booked.
 */
export function bookClosuresFor(db: Db, actor: SessionUser, employeeId: number, now: Date = new Date(), from?: IsoDate): void {
  const employee = loadEmployee(db, employeeId)
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  for (const closure of loadClosures(db, employee.facilityId)) {
    if (from !== undefined && closure.endDate < from) continue
    bookClosure(db, actor, employee.facilityId, closure, [employee], now, { from })
  }
}

/**
 * Books the closures of the employee's facility for them on the days from `from` (before `until` when given, exclusive),
 * as creating the closure would have (working days only, leave in vacation mode with the joiner limit, help-out days
 * skipped), but only in cells that are still empty: nothing is overwritten, so running it again books nothing new.
 * Someone who moved into the facility (facilitySince set, see moveEmployeeToFacility) gets them only from that day on:
 * the days before belong to the other facility. A facilitySince of null means the person belongs to the facility from
 * the start, so all their days are its own and nothing has to be moved. Returns the number of days booked.
 */
export function bookClosuresBetween(
  db: Db, actor: SessionUser, employeeId: number, from: IsoDate, until: IsoDate | null, now: Date = new Date(),
): number {
  const employee = loadEmployee(db, employeeId)
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  const since = db.select({ since: employees.facilitySince }).from(employees).where(eq(employees.id, employeeId)).get()?.since
  const start = since != null && since > from ? since : from
  const onlyEmpty = (_employeeId: number, date: IsoDate) => date >= start && (until === null || date < until)
  let booked = 0
  for (const closure of loadClosures(db, employee.facilityId)) {
    if (closure.endDate < start || (until !== null && closure.startDate >= until)) continue
    booked += bookClosure(db, actor, employee.facilityId, closure, [employee], now, { onlyEmpty }).length
  }
  return booked
}

/**
 * After the facility's holiday rules changed (state or Bavaria flag, the new rules already stored): books its closures
 * for its staff on the days that stopped being holidays, as creating the closure would have (leave in vacation mode),
 * so no closure is left with a hole. Only cells that are still empty and only days since each one moved in; days
 * that became holidays keep their entries. `notBefore`: no day before it is touched (a change of the rules for 24 and
 * 31 December applies from its effective year on only).
 */
export function bookFreedClosureDays(
  db: Db, actor: SessionUser, facilityId: number, before: HolidayRules, now: Date, notBefore: IsoDate | null = null,
): void {
  const list = loadClosures(db, facilityId)
  if (list.length === 0) return
  const after = facilityHolidayRules(db, facilityId)
  const since = new Map(db.select({ id: employees.id, since: employees.facilitySince }).from(employees)
    .where(eq(employees.facilityId, facilityId)).all().map(row => [row.id, row.since]))
  const onlyEmpty = (employeeId: number, date: IsoDate) => {
    const from = since.get(employeeId)
    return (notBefore === null || date >= notBefore) && isHolidayIn(date, before) && !isHolidayIn(date, after)
      && (from == null || date >= from)
  }
  const staff = loadEmployees(db, facilityId)
  for (const closure of list) bookClosure(db, actor, facilityId, closure, staff, now, { onlyEmpty })
}

/**
 * After „Urlaub nur an Schließtagen“ was switched on or off: the person's bookings of the home facility's closures in
 * „Schließtag“ mode from `from` on follow the new years (closureAppliesTo). Where such a closure no longer frees them, its
 * linked entries are removed (the day becomes an ordinary working day); where it frees them again, it is booked into the
 * cells that are still empty (a duty planned meanwhile stays). Closures in „Urlaub“ mode are booked alike either way and
 * stay as they are; so do the days before `from`. Each changed cell is logged (applyToCells logs the bookings).
 */
export function rebookClosureDaysOf(db: Db, actor: SessionUser, employeeId: number, from: IsoDate, now: Date): void {
  const employee = loadEmployee(db, employeeId)
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  const names = groupNames(db, employee.facilityId)
  for (const closure of loadClosures(db, employee.facilityId)) {
    if (closure.mode === 'vacation' || closure.endDate < from) continue
    // Closure days are home entries; a help-out is never touched with them.
    const gone = loadEntries(db, { closureId: closure.id, employeeId }).filter(entry => entry.helpFacilityId === null
      && entry.date >= from && !closureAppliesTo(employee, closure.mode, entry.date))
    for (const entry of gone) {
      const cell = { employeeId, date: entry.date }
      const before = describeCellAt(db, cell, names)
      db.delete(entries).where(eq(entries.id, entry.id)).run()
      logChange(db, {
        facilityId: employee.facilityId, ...cell, field: 'entry', before, after: describeCellAt(db, cell, names),
        actorId: actor.id, now: now.toISOString(),
      })
    }
    bookClosure(db, actor, employee.facilityId, closure, [employee], now, { onlyEmpty: (_employeeId, date) => date >= from })
  }
}

/**
 * Removes the employee's closure days of the facility from `from` on (someone moving away no longer has its closures);
 * earlier closure days stay as they were.
 */
export function unbookClosuresFrom(db: Db, actor: SessionUser, employeeId: number, facilityId: number, from: IsoDate, now: Date): void {
  const own = loadClosures(db, facilityId).map(closure => closure.id)
  if (own.length === 0) return
  // Closure days are home entries; a help-out is never removed with them.
  const booked = and(
    eq(entries.employeeId, employeeId), gte(entries.date, from), inArray(entries.closureId, own), isNull(entries.helpFacilityId),
  )
  const dates = [...new Set(db.select({ date: entries.date }).from(entries).where(booked).all().map(row => row.date))]
  const cells = dates.map(date => ({ employeeId, date }))
  const names = groupNames(db, facilityId)
  const before = cells.map(cell => describeCellAt(db, cell, names))
  db.delete(entries).where(booked).run()
  cells.forEach((cell, index) => logChange(db, {
    facilityId, ...cell, field: 'entry', before: before[index]!, after: describeCellAt(db, cell, names),
    actorId: actor.id, now: now.toISOString(),
  }))
}

/**
 * Changes a closure of the facility. A new label alone changes nothing in the plan. New dates or a new mode change it
 * in one transaction, touching only the closure's still-linked entries (unchanged since booking, the ones deleteClosure
 * removes, also of people who moved away since) and the newly covered days:
 * - linked entries on days the closure no longer covers are removed;
 * - with a new mode, the linked entries on days it still covers get the new code in place (in vacation mode within a
 *   joiner's leave limit), so whatever was added next to them stays; with the same mode they stay untouched; turned
 *   into „Urlaub“, a day from today on holding a Fortbildung with times entered by hand loses its booking instead (the
 *   course stays alone, no leave used – holdsHandCourse);
 * - „Urlaub nur an Schließtagen“ (closureAppliesTo): a closure turned into „Schließtag“ mode removes its linked entries of
 *   such a person in such a year (the days become ordinary working days); one turned into „Urlaub“ mode books its days
 *   still covered for them (they held no booking before): from today on as creating the closure would, on past days only
 *   into empty cells or cells holding only closure bookings – a past day she worked (a duty, a timed entry or stamped
 *   time) keeps its entries, gets no Urlaub and is named in `keptWorkDays` (to be checked by hand);
 * - newly covered days are booked as creating the closure would (working days from facilitySince on, help-out days
 *   skipped, a joiner's limit after the days already booked), but only into empty cells: entries there stay.
 * A day changed by hand is no longer linked and stays as it is, even a cleared one. Each changed cell is logged.
 */
export function updateClosure(
  db: Db, actor: SessionUser, facilityId: number, id: number, input: ClosureInput, now: Date = new Date(),
): ClosureUpdateDto {
  const current = loadClosures(db, facilityId).find(closure => closure.id === id)
  if (!current) throw new ServiceError(404, 'closure_not_found')
  const label = checkedLabel(input)
  // A closure with a Pflichttermin: new dates, another mode or the Termin itself need its rights too (closureRequirement.ts).
  if (touchesRequirement(current, linkedEventId(db, id) !== null, input)) assertClosureRequirementRight(actor)
  const replan = input.startDate !== current.startDate || input.endDate !== current.endDate || input.mode !== current.mode

  return db.transaction((tx) => {
    // Closures decide the tablet's open days: an unlock that ran out must not come back on a day that opens again.
    deleteExpiredUnlocks(tx, now)
    const closure = tx.update(closures).set({ startDate: input.startDate, endDate: input.endDate, label, mode: input.mode })
      .where(eq(closures.id, id)).returning(closureColumns).get()!
    if (!replan) {
      const planEntries = syncClosureRequirement(tx, actor, facilityId, closure, input.requirement, now)
      return { ...closure, keptWorkDays: [], planEntries }
    }
    const names = groupNames(tx, facilityId)
    const stamp = now.toISOString()
    /** Writes the cell of one linked entry and logs the change. */
    const change = (entry: { employeeId: number; date: IsoDate }, write: () => void) => {
      const cell = { employeeId: entry.employeeId, date: entry.date }
      const before = describeCellAt(tx, cell, names)
      write()
      logChange(tx, { facilityId, ...cell, field: 'entry', before, after: describeCellAt(tx, cell, names), actorId: actor.id, now: stamp })
    }
    const covered = (date: IsoDate) => date >= closure.startDate && date <= closure.endDate
    // Closure days are home entries; a help-out is never touched with them.
    const linked = loadEntries(tx, { closureId: id }).filter(entry => entry.helpFacilityId === null)
    for (const entry of linked.filter(entry => !covered(entry.date))) {
      change(entry, () => tx.delete(entries).where(eq(entries.id, entry.id)).run())
    }
    if (closure.mode !== current.mode) {
      const codeIds = { vacation: closureCodeId(tx, 'vacation'), closure_day: closureCodeId(tx, 'closure_day') }
      const kept = linked.filter(entry => covered(entry.date)).sort((a, b) => a.date.localeCompare(b.date))
      for (const [employeeId, list] of Map.groupBy(kept, entry => entry.employeeId)) {
        const employee = loadEmployee(tx, employeeId)
        // „Urlaub nur an Schließtagen“: a „Schließtag“ is no closure for them – the day becomes an ordinary working day.
        const gone = list.filter(entry => employee && !closureAppliesTo(employee, closure.mode, entry.date))
        for (const entry of gone) change(entry, () => tx.delete(entries).where(eq(entries.id, entry.id)).run())
        // Now an „Urlaub“ closure: from today on, a day holding a Fortbildung with times entered by hand beside the
        // Schließtag loses the booking instead – the course stays alone and uses no leave (as before 2026-12-14, when
        // such a course replaced the Schließtag); Urlaub beside a course would cost a leave day on a working day.
        const today = todayIso(now)
        const courseDays = closure.mode === 'vacation'
          ? list.filter(entry => !gone.includes(entry) && entry.date >= today && holdsHandCourse(tx, entry.employeeId, entry.date))
          : []
        for (const entry of courseDays) change(entry, () => tx.delete(entries).where(eq(entries.id, entry.id)).run())
        const rest = list.filter(entry => !gone.includes(entry) && !courseDays.includes(entry))
        const leave = new Set(closure.mode === 'vacation' && employee ? splitLeave(tx, employee, rest.map(entry => entry.date)).vacation : [])
        for (const entry of rest) {
          const absenceCodeId = leave.has(entry.date) ? codeIds.vacation : codeIds.closure_day
          change(entry, () => {
            tx.update(entries).set({ absenceCodeId, updatedAt: stamp, updatedBy: actor.id }).where(eq(entries.id, entry.id)).run()
            // Now an „Urlaub“ closure: a Pflichttermin's Fortbildung booked beside the Schließtag goes, as an „Urlaub“
            // closure made over it would replace it (Urlaub keeps the day free of the Termin, eventTraining.ts).
            // Days before today stay as they are (the record of who was there), as the Termin's own delete rules keep them.
            if (closure.mode === 'vacation' && entry.date >= todayIso(now)) {
              tx.delete(entries).where(and(
                eq(entries.employeeId, entry.employeeId), eq(entries.date, entry.date), isNotNull(entries.calendarEventId), isNull(entries.helpFacilityId),
              )).run()
            }
          })
        }
      }
    }
    const staff = loadEmployees(tx, facilityId)
    // Newly covered days (applyToCells logs them).
    bookClosure(tx, actor, facilityId, closure, staff, now, {
      onlyEmpty: (_employeeId, date) => date < current.startDate || date > current.endDate,
    })
    // The days still covered that the closure in its former mode did not free (only „Urlaub nur an Schließtagen“ with a
    // former „Schließtag“): booked now as creating the closure would – on past days only where she did not work.
    const keptWorkDays: ClosureUpdateDto['keptWorkDays'] = []
    if (closure.mode !== current.mode) {
      const byId = new Map(staff.map(employee => [employee.id, employee]))
      const today = todayIso(now)
      bookClosure(tx, actor, facilityId, closure, staff, now, {
        only: (employeeId, date) => {
          if (date < current.startDate || date > current.endDate || closureAppliesTo(byId.get(employeeId)!, current.mode, date)) return false
          if (date >= today) return true
          const past = pastCell(tx, employeeId, date)
          // A help-out day is skipped by the booking anyway (another plan).
          if (past.worked && typeof cellOwner(tx, employeeId, date) !== 'number') {
            keptWorkDays.push({ employeeId, name: byId.get(employeeId)!.name, date })
          }
          return past.replaceable
        },
      })
    }
    // The linked Pflichttermin follows (closureRequirement.ts): moved, changed, or removed with „Urlaub“ mode.
    const planEntries = syncClosureRequirement(tx, actor, facilityId, closure, input.requirement, now)
    return { ...closure, keptWorkDays, planEntries }
  })
}

/** The person's own plan holds a Fortbildung with times entered by hand (not made from a Pflichttermin) on the day. */
function holdsHandCourse(db: Db, employeeId: number, date: IsoDate): boolean {
  return db.select({ id: entries.id }).from(entries).innerJoin(absenceCodes, eq(absenceCodes.id, entries.absenceCodeId)).where(and(
    eq(entries.employeeId, employeeId), eq(entries.date, date), eq(absenceCodes.key, 'training'), isNotNull(entries.start),
    isNotNull(entries.end), isNull(entries.calendarEventId), isNull(entries.helpFacilityId),
  )).limit(1).get() !== undefined
}

/**
 * A past day of the person's own plan (help-outs left out) before a closure books it: replaceable when the cell is empty
 * or holds only closure bookings and nothing was stamped; worked when it holds a duty or a timed entry, or stamped time.
 */
function pastCell(db: Db, employeeId: number, date: IsoDate): { replaceable: boolean; worked: boolean } {
  const own = db.select({ kind: entries.kind, start: entries.start, closureId: entries.closureId }).from(entries)
    .where(and(eq(entries.employeeId, employeeId), eq(entries.date, date), isNull(entries.helpFacilityId))).all()
  const stamped = db.select({ id: timeRecords.id }).from(timeRecords)
    .where(and(eq(timeRecords.employeeId, employeeId), eq(timeRecords.date, date))).get() !== undefined
  const worked = stamped || own.some(entry => entry.kind === 'shift' || entry.kind === 'special' || (entry.kind === 'code' && entry.start !== null))
  return { replaceable: !stamped && own.every(entry => entry.closureId !== null), worked }
}

export function deleteClosure(db: Db, actor: SessionUser, facilityId: number, id: number, now: Date = new Date()): void {
  const own = db.select({ id: closures.id }).from(closures).where(and(eq(closures.id, id), eq(closures.facilityId, facilityId))).get()
  if (!own) throw new ServiceError(404, 'closure_not_found')
  if (linkedEventId(db, id) !== null) assertClosureRequirementRight(actor)
  db.transaction((tx) => {
    deleteExpiredUnlocks(tx, now)
    // Its Pflichttermin first, with the Termin's delete rules (closureRequirement.ts).
    removeClosureRequirement(tx, actor, facilityId, id, now)
    const cells = loadEntries(tx, { closureId: id }).filter(entry => entry.helpFacilityId === null)
      .map(entry => ({ employeeId: entry.employeeId, date: entry.date }))
    const names = groupNames(tx, facilityId)
    const before = cells.map(cell => describeCellAt(tx, cell, names))
    // Closure days are home entries; a help-out is never removed with them.
    tx.delete(entries).where(and(eq(entries.closureId, id), isNull(entries.helpFacilityId))).run()
    cells.forEach((cell, index) => logChange(tx, {
      facilityId, ...cell, field: 'entry', before: before[index]!, after: describeCellAt(tx, cell, names),
      actorId: actor.id, now: now.toISOString(),
    }))
    tx.delete(closures).where(eq(closures.id, id)).run()
  })
}
