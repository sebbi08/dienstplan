import { and, asc, eq, gte, isNull, lt, lte } from 'drizzle-orm'
import type { ActualTime } from '../../shared/domain/balance'
import {
  computeDay, countedEntries, creditsTargetOnly, flexibleExtra, hasPlannedDuty, isFullDayTimed, isWorkEntry, stampedWholeHomeOffice, usesRecords,
  wholeTimedDayDecides,
} from '../../shared/domain/balance'
import { cellKey } from '../../shared/domain/cells'
import { addDays, daysInMonth, isWeekend, monthDates, toIsoDate, weekday } from '../../shared/domain/dates'
import { describeCellDetailed } from '../../shared/domain/describe'
import { holidayIn } from '../../shared/domain/holidays'
import { isPrivateCode, maskPrivateEntry } from '../../shared/domain/maternity'
import {
  creditedDayMinutes, dayCreditedMinutes, isHomeOffice, mayStampVia, recordedDay, stampedDayEntries, stampsOffPlanOn, todayRecorded,
  todayWorked, workedDayEntries, type TodayWorked,
} from '../../shared/domain/stamping'
import { countsForBalance, isEmployedOn } from '../../shared/domain/targets'
import { dayMarks, summarizeMarks } from '../../shared/domain/timeMarks'
import { formatTime } from '../../shared/domain/time'
import { nowInBerlin, recordedMinutes } from '../../shared/domain/timeRecords'
import type { CodeKey, IsoDate, Minutes } from '../../shared/domain/types'
import { timeWarnings } from '../../shared/domain/warnings'
import { recordedLawWarnings } from '../../shared/domain/workingTimeLaw'
import type { EntryDto, FullDayDto, OpenRecordDto, SessionUser, StampAction, TimeMonthDto, TimeRecordDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { earlyClosures, employees, timeDayCredits, timeDayNotes, timeRecordChanges, timeRecords, users } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { activeTrackingFrom, getTimeTrackingFrom } from './appSettings'
import { loadSickLeaves, sickLeaveDates, sickLeavesByCell } from './earlySickLeaves'
import { assertEmployee } from './employees'
import { loadCodes, loadEmployees, loadEntries, type EmployeeRecord } from './queries'
import { getTimeMarkSettings } from './timeMarkSettings'
import { returnedLeaveByEmployee, vacationStampOf, vacationStampRows } from './vacationStamps'

/** Codes the admin enters per day on the time page (written to the plan). */
const ABSENCE_KEYS: CodeKey[] = [
  'vacation', 'overtime_off', 'special_leave', 'sick', 'child_sick', 'maternity', 'employment_ban', 'training', 'school',
]

export interface TimeRecordFilter {
  employeeId?: number
  /** Only records of the facility's employees. */
  facilityId?: number
  from?: IsoDate
  to?: IsoDate
}

/** A kept day credit as stamped time: only with minutes (a credit of 0 was no stamp; effectiveReturn). */
const keptCredit = (minutes: number | undefined) => minutes !== undefined && minutes > 0 ? minutes : null

/** Minutes of the day's closed records (the hint „An einem Urlaubstag gestempelt“), null without any. */
function stampedMinutesOf(records: TimeRecordDto[]): number | null {
  const closed = records.filter(record => record.end !== null)
  return closed.length ? recordedMinutes(closed) : null
}

export function loadTimeRecords(db: Db, filter: TimeRecordFilter = {}): TimeRecordDto[] {
  return db.select({ record: timeRecords, editor: users.username })
    .from(timeRecords)
    .innerJoin(employees, eq(timeRecords.employeeId, employees.id))
    .leftJoin(users, eq(timeRecords.editedBy, users.id))
    .where(and(
      filter.employeeId !== undefined ? eq(timeRecords.employeeId, filter.employeeId) : undefined,
      filter.facilityId !== undefined ? eq(employees.facilityId, filter.facilityId) : undefined,
      filter.from ? gte(timeRecords.date, filter.from) : undefined,
      filter.to ? lte(timeRecords.date, filter.to) : undefined,
    ))
    .orderBy(asc(timeRecords.date), asc(timeRecords.start), asc(timeRecords.id))
    .all()
    .map(({ record, editor }) => ({
      id: record.id, employeeId: record.employeeId, date: record.date, start: record.start, end: record.end,
      source: record.source, edited: record.source === 'admin' || record.editedAt !== null,
      editedBy: editor ?? null, editedAt: record.editedAt,
      offline: record.offline, clockSkewMinutes: record.clockSkewMinutes,
    }))
}

/** The time records of a facility as the hours account counts them, per employee (load once, reuse for sheet and balance). */
export type ActualTimeOf = (employeeId: number) => ActualTime | undefined

/**
 * Per employee of the facility: recorded minutes for the balance, or undefined while time tracking is not active. The
 * minutes of home-office entries („Homeoffice – zählt ohne Stempeln“) count as recorded, minutes also clocked once. Days
 * marked "Im Dienst erkrankt" are credited from the plan instead (plannedDates), so balances, week totals and the
 * time page all count the planned working time of such a day.
 */
export function actualTimeFor(db: Db, facilityId: number, today: IsoDate): ActualTimeOf {
  const from = activeTrackingFrom(db, facilityId, today)
  if (from === null) return () => undefined
  const byEmployee = new Map<number, Map<IsoDate, TimeRecordDto[]>>()
  for (const record of loadTimeRecords(db, { from, facilityId })) {
    const days = byEmployee.get(record.employeeId) ?? new Map<IsoDate, TimeRecordDto[]>()
    days.set(record.date, [...(days.get(record.date) ?? []), record])
    byEmployee.set(record.employeeId, days)
  }
  // With automatic breaks the planned break of the day is deducted from the clocked time; home-office entries count
  // as if stamped (dayCreditedMinutes), so their days count even without records.
  const staff = loadEmployees(db, facilityId)
  const breakModes = new Map(staff.map(employee => [employee.id, employee.breakMode]))
  // „Flexible Arbeitszeit“: a stamped day counts the stamps instead of the plan's home office (stampedDayEntries), a
  // free day adds them on top (computeDay); days whose Urlaub was given back count without it.
  const flexible = new Set(staff.filter(employee => employee.flexibleHours).map(employee => employee.id))
  const returned = returnedLeaveByEmployee(db, facilityId)
  const dayEntries = new Map<number, Map<IsoDate, EntryDto[]>>()
  const homeOfficeDates = new Map<number, Set<IsoDate>>()
  for (const entry of loadEntries(db, { from, to: today, homeFacilityId: facilityId })) {
    const days = dayEntries.get(entry.employeeId) ?? new Map<IsoDate, EntryDto[]>()
    days.set(entry.date, [...(days.get(entry.date) ?? []), entry])
    dayEntries.set(entry.employeeId, days)
    if (isHomeOffice(entry)) homeOfficeDates.set(entry.employeeId, (homeOfficeDates.get(entry.employeeId) ?? new Set()).add(entry.date))
  }
  const sickDates = sickLeaveDates(db, facilityId, from)
  const credits = loadDayCredits(db, facilityId, from)
  return (employeeId) => {
    const mode = breakModes.get(employeeId) ?? 'stamp'
    const isFlexible = flexible.has(employeeId)
    const records = byEmployee.get(employeeId) ?? new Map<IsoDate, TimeRecordDto[]>()
    const minutesByDate = new Map<IsoDate, number>()
    for (const date of new Set([...records.keys(), ...homeOfficeDates.get(employeeId) ?? []])) {
      const dayRecords = records.get(date) ?? []
      minutesByDate.set(date, creditedDayMinutes(dayRecords, dayEntries.get(employeeId)?.get(date) ?? [], mode, isFlexible))
    }
    // A day whose stamps went after their period counts what it counted then (the home office included); a record
    // entered on it later adds its own minutes.
    const credited = credits.get(employeeId) ?? new Map<IsoDate, number>()
    for (const [date, minutes] of credited) {
      const later = records.get(date)
      minutesByDate.set(date, minutes + (later ? dayCreditedMinutes(later, [], mode) : 0))
    }
    return {
      from, today, minutesByDate, plannedDates: sickDates.get(employeeId) ?? new Set(), creditedDates: new Set(credited.keys()),
      flexible: isFlexible, returnedLeave: returned.get(employeeId) ?? new Set(),
    }
  }
}

/**
 * The kept day credits (time_day_credits) of the facility's employees from `from` on, per employee and day: what the
 * days of deleted stamps counted in the hours account (server/services/retentionOldRows.ts).
 */
function loadDayCredits(db: Db, facilityId: number, from: IsoDate): Map<number, Map<IsoDate, number>> {
  const rows = db.select({ employeeId: timeDayCredits.employeeId, date: timeDayCredits.date, minutes: timeDayCredits.minutes })
    .from(timeDayCredits).innerJoin(employees, eq(employees.id, timeDayCredits.employeeId))
    .where(and(eq(employees.facilityId, facilityId), gte(timeDayCredits.date, from))).all()
  const result = new Map<number, Map<IsoDate, number>>()
  for (const row of rows) result.set(row.employeeId, (result.get(row.employeeId) ?? new Map()).set(row.date, row.minutes))
  return result
}

/**
 * „Heute gearbeitet“ of one employee (shared todayWorked on today's records and plan entries, the employee's break mode):
 * null while the time tracking of the home facility is not active, when not employed today or with nothing recorded.
 */
export function todayWorkedOf(db: Db, employee: EmployeeRecord, today: IsoDate, nowMinutes: Minutes): TodayWorked | null {
  if (activeTrackingFrom(db, employee.facilityId, today) === null || !isEmployedOn(employee.info, today)) return null
  const records = loadTimeRecords(db, { employeeId: employee.id, from: today, to: today })
  const entries = stampedDayEntries(loadEntries(db, { employeeId: employee.id, from: today, to: today }), records, employee.flexibleHours)
  return todayWorked(records, entries, employee.breakMode, nowMinutes)
}

/** Clocks the employee in or out now. Only today's open record can be closed; older ones are fixed by the admin. */
export function stamp(db: Db, employeeId: number, action: StampAction, source: 'self' | 'terminal', now: Date = new Date()): TimeRecordDto {
  const { date, minutes } = nowInBerlin(now)
  const employee = db.select().from(employees).where(eq(employees.id, employeeId)).get()
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  if (activeTrackingFrom(db, employee.facilityId, date) === null) throw new ServiceError(400, 'time_tracking_off')
  // The tablet always works; the Leitung decides per employee whether the own phone may be used as well.
  if (!mayStampVia(employee.stampVia, source)) throw new ServiceError(403, 'stamp_tablet_only')

  return db.transaction((tx) => {
    const open = tx.select().from(timeRecords)
      .where(and(eq(timeRecords.employeeId, employeeId), eq(timeRecords.date, date), isNull(timeRecords.end))).get()
    let id: number
    if (action === 'in') {
      if (open) throw new ServiceError(409, 'already_clocked_in')
      id = tx.insert(timeRecords).values({
        employeeId, date, start: minutes, end: null, source, createdAt: now.toISOString(),
      }).returning().get().id
    }
    else {
      if (!open) throw new ServiceError(409, 'not_clocked_in')
      tx.update(timeRecords).set({ end: Math.max(minutes, open.start) }).where(eq(timeRecords.id, open.id)).run()
      id = open.id
    }
    return loadTimeRecords(tx, { employeeId, from: date, to: date }).find(record => record.id === id)!
  })
}

const describeSpan = (record: { start: Minutes; end: Minutes | null } | null) =>
  record === null ? '—' : `${formatTime(record.start)}–${record.end === null ? '…' : formatTime(record.end)}`

/** A record of one of the facility's employees; otherwise record_not_found. */
function findRecord(db: Db, facilityId: number, id: number) {
  const row = db.select({ record: timeRecords }).from(timeRecords)
    .innerJoin(employees, eq(timeRecords.employeeId, employees.id))
    .where(and(eq(timeRecords.id, id), eq(employees.facilityId, facilityId))).get()
  if (!row) throw new ServiceError(404, 'record_not_found')
  return row.record
}

/** Admin corrections: end after start, not in the future, no overlap with other records of the day. */
function assertSpan(db: Db, employeeId: number, date: IsoDate, start: Minutes, end: Minutes, ignoreId: number | null, now: Date): void {
  if (end <= start) throw new ServiceError(400, 'span_end_before_start')
  const current = nowInBerlin(now)
  if (date > current.date || (date === current.date && end > current.minutes)) throw new ServiceError(400, 'record_in_future')
  const overlapping = db.select().from(timeRecords)
    .where(and(eq(timeRecords.employeeId, employeeId), eq(timeRecords.date, date))).all()
    .some(other => other.id !== ignoreId && start < (other.end ?? 24 * 60) && other.start < end)
  if (overlapping) throw new ServiceError(400, 'record_overlap')
}

function logRecordChange(db: Db, actor: SessionUser, record: { employeeId: number; date: IsoDate }, recordId: number | null, before: string, after: string, now: Date): void {
  db.insert(timeRecordChanges).values({
    employeeId: record.employeeId, date: record.date, recordId, before, after, actorId: actor.id, at: now.toISOString(),
  }).run()
}

export function createRecord(
  db: Db, actor: SessionUser, facilityId: number, input: { employeeId: number; date: IsoDate; start: Minutes; end: Minutes },
  now: Date = new Date(),
): void {
  assertEmployee(db, facilityId, input.employeeId)
  db.transaction((tx) => {
    assertSpan(tx, input.employeeId, input.date, input.start, input.end, null, now)
    const row = tx.insert(timeRecords).values({
      ...input, source: 'admin', editedBy: actor.id, editedAt: now.toISOString(), createdAt: now.toISOString(),
    }).returning().get()
    logRecordChange(tx, actor, input, row.id, '—', describeSpan(input), now)
  })
}

export function updateRecord(
  db: Db, actor: SessionUser, facilityId: number, id: number, span: { start: Minutes; end: Minutes }, now: Date = new Date(),
): void {
  const record = findRecord(db, facilityId, id)
  db.transaction((tx) => {
    assertSpan(tx, record.employeeId, record.date, span.start, span.end, id, now)
    tx.update(timeRecords).set({ ...span, editedBy: actor.id, editedAt: now.toISOString() }).where(eq(timeRecords.id, id)).run()
    logRecordChange(tx, actor, record, id, describeSpan(record), describeSpan(span), now)
  })
}

export function deleteRecord(db: Db, actor: SessionUser, facilityId: number, id: number, now: Date = new Date()): void {
  const record = findRecord(db, facilityId, id)
  db.transaction((tx) => {
    tx.delete(timeRecords).where(eq(timeRecords.id, id)).run()
    logRecordChange(tx, actor, record, null, describeSpan(record), '—', now)
  })
}

/** Records of earlier days still open (forgotten clock-outs) of the facility's employees. */
export function listOpenRecords(db: Db, facilityId: number, today: IsoDate): OpenRecordDto[] {
  return db.select({ record: timeRecords, name: employees.name })
    .from(timeRecords).innerJoin(employees, eq(timeRecords.employeeId, employees.id))
    .where(and(eq(employees.facilityId, facilityId), isNull(timeRecords.end), lt(timeRecords.date, today)))
    .orderBy(asc(timeRecords.date), asc(employees.sortOrder)).all()
    .map(({ record, name }) => ({ id: record.id, employeeId: record.employeeId, name, date: record.date, start: record.start }))
}

/**
 * The day's whole Büro/VZ day without times, shown on the time page with what it credits (the target) instead of a time
 * range; null when there is none or a full-day absence decides the day.
 */
function fullDayOf(dayEntries: EntryDto[], credited: Minutes): FullDayDto | null {
  if (dayEntries.some(entry => entry.creditMode === 'daily_target')) return null
  // Not a timed Schließtag beside a full-credit Fortbildung: the course line shows (wholeTimedDayDecides).
  const entry = wholeTimedDayDecides(dayEntries) ? dayEntries.find(isFullDayTimed) : undefined
  return entry ? { label: entry.label, homeOffice: entry.homeOffice, minutes: credited } : null
}

/**
 * The time sheet of one employee and month for Leitung and Träger, with late arrivals and early leaving marked under
 * the facility's settings. `nowMinutes` is the current minute of `today` (early leaving today waits for the planned end).
 * Without `showsProtected` (a viewer without employees.sickness) Krank, Kind krank, Mutterschutz and Beschäftigungsverbot
 * read alike „abwesend“ in the plan column, are not offered, and no „Im Dienst erkrankt“ is sent (the figures use the
 * real entries).
 */
export function getTimeMonth(
  db: Db, facilityId: number, employeeId: number, year: number, month: number, today: IsoDate,
  nowMinutes: Minutes = nowInBerlin(new Date()).minutes, showsProtected = true,
  actualOf: ActualTimeOf = actualTimeFor(db, facilityId, today),
): TimeMonthDto {
  const employee = loadEmployees(db, facilityId).find(candidate => candidate.id === employeeId)
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  const monthStart = toIsoDate(year, month, 1)
  const monthEnd = toIsoDate(year, month, daysInMonth(year, month))
  // From the day before the month: the rest period (§ 5 ArbZG) of its first day.
  const dayBefore = addDays(monthStart, -1)
  const entriesByDate = Map.groupBy(loadEntries(db, { employeeId, from: dayBefore, to: monthEnd }), entry => entry.date)
  const recordsByDate = Map.groupBy(loadTimeRecords(db, { employeeId, from: dayBefore, to: monthEnd }), record => record.date)
  const changes = db.select({ change: timeRecordChanges, actor: users.username })
    .from(timeRecordChanges).leftJoin(users, eq(timeRecordChanges.actorId, users.id))
    .where(and(eq(timeRecordChanges.employeeId, employeeId), gte(timeRecordChanges.date, monthStart), lte(timeRecordChanges.date, monthEnd)))
    .orderBy(asc(timeRecordChanges.id)).all()
  const actual = actualOf(employeeId)
  const trackingFrom = getTimeTrackingFrom(db, facilityId)
  const isAbsence = (key: CodeKey | null) => key !== null && ABSENCE_KEYS.includes(key)
  const notes = new Map(db.select().from(timeDayNotes)
    .where(and(eq(timeDayNotes.employeeId, employeeId), gte(timeDayNotes.date, monthStart), lte(timeDayNotes.date, monthEnd))).all()
    .map(row => [row.date, row.note]))
  // From the day before too: a marked day gives no stamped end for the next day's rest period.
  const sickLeaves = sickLeavesByCell(loadSickLeaves(db, [employeeId], dayBefore, monthEnd))
  const markSettings = getTimeMarkSettings(db, facilityId)
  // „An einem Urlaubstag gestempelt“: what was done about such days of the month (vacationStamps.ts).
  const handled = new Map(vacationStampRows(db, employeeId, monthStart, monthEnd).map(row => [row.date, row]))
  const flexible = employee.flexibleHours
  // "Frühere Schließung" of any facility in the month: the day's last duty ends at its facility's closing time at the latest.
  const closings = new Map(db.select().from(earlyClosures)
    .where(and(gte(earlyClosures.date, monthStart), lte(earlyClosures.date, monthEnd))).all()
    .map(row => [`${row.facilityId}:${row.date}`, row.closedFrom]))
  const closedFromOfLastDuty = (dayEntries: EntryDto[], date: IsoDate): Minutes | null => {
    const last = dayEntries.filter(entry => isWorkEntry(entry) && entry.end !== null).sort((a, b) => b.end! - a.end!)[0]
    return last ? closings.get(`${last.helpFacilityId ?? facilityId}:${date}`) ?? null : null
  }

  /**
   * A day's entries as its stamps are checked (workedDayEntries): without an Urlaub given back, for a flexible person
   * without the planned home office of a stamped day and the free code of a stamped free day – as the hours account counts.
   */
  const workedEntriesOf = (date: IsoDate, records: TimeRecordDto[]) =>
    workedDayEntries(countedEntries(entriesByDate.get(date) ?? [], date, actual), records, flexible)

  /**
   * The working time law hints (§ 3, § 5 ArbZG) of a day of the range; the day before counts when it lies in it too and
   * is not marked „Im Dienst erkrankt“.
   */
  const lawWarnings = (date: IsoDate, records: TimeRecordDto[]) => {
    const before = addDays(date, -1)
    const previous = usesRecords(actual, before) && isEmployedOn(employee.info, before) && !sickLeaves[cellKey(employeeId, before)]
      ? { entries: workedEntriesOf(before, recordsByDate.get(before) ?? []), records: recordsByDate.get(before) ?? [] }
      : null
    return recordedLawWarnings(date, employeeId, { entries: workedEntriesOf(date, records), records }, employee.breakMode, previous)
  }

  const days = monthDates(year, month).map((date) => {
    const dayEntries = entriesByDate.get(date) ?? []
    const records = recordsByDate.get(date) ?? []
    // A day whose Urlaub was given back counts without it (the plan column still shows the plan).
    const counting = countedEntries(dayEntries, date, actual)
    const returned = counting.length !== dayEntries.length
    // „Flexible Arbeitszeit“: a stamped day shows and counts the stamps instead of the plan's home office.
    const stampedEntries = stampedDayEntries(dayEntries, records, flexible)
    const planned = computeDay(employee.info, date, counting)
    const counted = computeDay(employee.info, date, dayEntries, actual)
    // A whole home-office day the person stamped: the stamps count (flexible), not the target.
    const stampedHomeOffice = stampedWholeHomeOffice(counting, date, actual)
    // Only the absences entered on the time page; Feiertag/Schließtag still credit the target (computeDay).
    const absence = dayEntries.some(entry => isAbsence(entry.codeKey))
    const otherEntries = dayEntries.some(entry => !isAbsence(entry.codeKey))
    // A day whose stamps went after their period (only its credit is kept) gets no hints about stamps or times.
    const purged = actual?.creditedDates?.has(date) === true
    const inRange = actual !== undefined && usesRecords(actual, date) && isEmployedOn(employee.info, date) && !purged
    // "Im Dienst erkrankt": the stamped times stay visible, the planned time counts and the day gets no time hints.
    const sickLeave = sickLeaves[cellKey(employeeId, date)] ?? null
    // The current times (after corrections) against all planned work of the day, help-outs elsewhere included, as
    // for the time hints. Someone who fell ill during duty did not leave early.
    // „Flexible Arbeitszeit“: never „zu spät“ or „früher gegangen“.
    const marks = !flexible && actual !== undefined && actual.from <= date && date <= today && isEmployedOn(employee.info, date) && !purged
      ? dayMarks(dayEntries, records, {
          tolerance: markSettings.toleranceMinutes, markEarly: markSettings.markEarlyLeave && !sickLeave,
          now: date === today ? nowMinutes : null, closedFrom: closedFromOfLastDuty(dayEntries, date),
        })
      : { lateMinutes: null, earlyMinutes: null }
    return {
      // The time sheet is the person's: holidays of their home facility.
      date, weekday: weekday(date), isWeekend: isWeekend(date), holidayKey: holidayIn(date, employee.info.holidays),
      plan: describeCellDetailed(showsProtected ? dayEntries : dayEntries.map(maskPrivateEntry)),
      plannedMinutes: planned.credit, target: planned.target,
      records,
      // Home office counts as recorded on days of the tracking range only (as the balance); outside, the plan shows.
      ...recordedDay(records, stampedEntries, usesRecords(actual, date)),
      counted: counted.credit,
      // Only these days add up to the sheet's Soll and Differenz (the hours account starts at balanceStart).
      inBalance: countsForBalance(employee.info, date),
      usesRecords: usesRecords(actual, date), absence, otherEntries,
      targetCredit: creditsTargetOnly(counting) && !stampedHomeOffice,
      fullDay: stampedHomeOffice ? null : fullDayOf(counting, counted.credit),
      // Stamps away from the plan are fine for a flexible person and on a day given back.
      warnings: inRange && !sickLeave
        ? [
            ...timeWarnings(
              date, employeeId, workedDayEntries(counting, records, flexible), records, employee.breakMode,
              stampsOffPlanOn(employee.info, date, flexible, returned),
            ),
            ...lawWarnings(date, records),
          ]
        : [],
      note: notes.get(date) ?? '',
      changes: changes.filter(({ change }) => change.date === date)
        .map(({ change, actor }) => ({ before: change.before, after: change.after, actor: actor ?? null, at: change.at })),
      plannedDuty: hasPlannedDuty(dayEntries),
      sickLeave: showsProtected ? sickLeave : null,
      // Stamped, but the plan counts: „Im Dienst erkrankt“ or a whole Büro/home-office day – one neutral note for both.
      planCounted: records.length > 0 && !stampedHomeOffice && (sickLeave !== null || wholeTimedDayDecides(counting)),
      ...marks,
      // Today's row: „Ist“ so far, gross like the other days (an open record until now); it stays out of every sum.
      todayRecorded: date === today && actual !== undefined && actual.from <= today && isEmployedOn(employee.info, date)
        ? todayRecorded(records, stampedEntries, nowMinutes)
        : null,
      extraMinutes: flexibleExtra(counting, date, actual),
      stampsNotCounted: !flexible && !purged && actual !== undefined && flexibleExtra(counting, date, { ...actual, flexible: true }) > 0,
      vacationStamp: vacationStampOf(
        employee.info, date, dayEntries, stampedMinutesOf(records) ?? (purged ? keptCredit(actual!.minutesByDate.get(date)) : null),
        handled.get(date), usesRecords(actual, date), returned,
      ),
    }
  })

  return {
    employee: { id: employee.id, name: employee.name },
    trackingFrom,
    absenceCodes: loadCodes(db).filter(code => isAbsence(code.key) && (showsProtected || !isPrivateCode(code.key))),
    days,
    marks: { ...summarizeMarks(days), ...markSettings },
  }
}

/** Sets the admin's reason note of one employee and day; an empty text removes it. */
export function setTimeDayNote(db: Db, facilityId: number, employeeId: number, date: IsoDate, note: string): void {
  assertEmployee(db, facilityId, employeeId)
  const text = note.trim()
  if (!text) {
    db.delete(timeDayNotes).where(and(eq(timeDayNotes.employeeId, employeeId), eq(timeDayNotes.date, date))).run()
    return
  }
  db.insert(timeDayNotes).values({ employeeId, date, note: text })
    .onConflictDoUpdate({ target: [timeDayNotes.employeeId, timeDayNotes.date], set: { note: text } }).run()
}
