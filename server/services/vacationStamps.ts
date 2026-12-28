import { and, asc, eq, exists, gt, gte, inArray, isNotNull, lt, lte, ne, sql, type SQL } from 'drizzle-orm'
import { VACATION } from '../../shared/domain/balance'
import { describeCellDetailed } from '../../shared/domain/describe'
import { can } from '../../shared/domain/permissions'
import { isLeaveWorkday } from '../../shared/domain/targets'
import { nowInBerlin, recordedMinutes } from '../../shared/domain/timeRecords'
import type { IsoDate } from '../../shared/domain/types'
import type { SessionUser, VacationStampDto, VacationStampItemDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { absenceCodes, employees, entries, facilities, timeDayCredits, timeRecords, vacationStampDays } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { employeeSubject, logAccess } from './accessLog'
import { activeTrackingFrom } from './appSettings'
import { logChange } from './changeLog'
import { actorName } from './formTemplates'
import { loadEmployee, loadEntries } from './queries'

/**
 * „An einem Urlaubstag gestempelt“ (docs/BETRIEB.md, approved 2026-12-28): closed time records on a day of the time
 * tracking's range [„Zeiterfassung ab“, today) whose plan has Urlaub on one of the person's leave days
 * (isLeaveWorkday). For every employee, flexible or not. Whoever sees the person's Zeiterfassung sees the hint on the
 * day; Leitung and Träger find each such day in „Offen für dich“ until it is handled: „Urlaubstag zurückgeben“ (the day
 * uses no leave and counts what was stamped, the plan entry stays as it is, so nothing needs releasing again; undone
 * with „Rückgabe zurücknehmen“) or „Zur Kenntnis genommen“. One row per person and day (vacation_stamp_days).
 *
 * A given-back day counts only while it still is one (effectiveReturns): Urlaub in the plan, a day of the range, and
 * stamped – a closed record, or the day credit kept when old stamps were deleted (retentionOldRows.ts). Otherwise the row
 * is ignored everywhere (leave and hours account count the Urlaub again) and stays stored: the time page still shows it
 * with „Rückgabe zurücknehmen“, and once the day is one again the decision counts again.
 */

/** Where a returned row counts: a day of the range of its person's facility with a closed record or a kept day credit. */
function effectiveReturn(): SQL {
  return and(
    eq(vacationStampDays.kind, 'returned'),
    exists(sql`(SELECT 1 FROM ${employees} INNER JOIN ${facilities} ON ${facilities.id} = ${employees.facilityId}
      WHERE ${employees.id} = ${vacationStampDays.employeeId} AND ${facilities.timeTrackingFrom} IS NOT NULL
      AND ${facilities.timeTrackingFrom} <= ${vacationStampDays.date})`),
    sql`(EXISTS (SELECT 1 FROM ${timeRecords} WHERE ${timeRecords.employeeId} = ${vacationStampDays.employeeId}
      AND ${timeRecords.date} = ${vacationStampDays.date} AND ${timeRecords.end} IS NOT NULL)
      OR EXISTS (SELECT 1 FROM ${timeDayCredits} WHERE ${timeDayCredits.employeeId} = ${vacationStampDays.employeeId}
      AND ${timeDayCredits.date} = ${vacationStampDays.date} AND ${timeDayCredits.minutes} > 0))`,
  )!
}

/** The given-back days that count (effectiveReturn), as rows, filtered further by `where`. */
function effectiveReturns(db: Db, ...where: (SQL | undefined)[]): { employeeId: number; date: IsoDate }[] {
  return db.select({ employeeId: vacationStampDays.employeeId, date: vacationStampDays.date }).from(vacationStampDays)
    .where(and(effectiveReturn(), ...where)).all()
}

/** The handled days of one person in [from, to] (both optional), counting or not. */
export function vacationStampRows(db: Db, employeeId: number, from?: IsoDate, to?: IsoDate) {
  return db.select().from(vacationStampDays).where(and(
    eq(vacationStampDays.employeeId, employeeId),
    from ? gte(vacationStampDays.date, from) : undefined,
    to ? lte(vacationStampDays.date, to) : undefined,
  )).orderBy(asc(vacationStampDays.date)).all()
}

/** The days whose Urlaub the person gave back and that count (effectiveReturn), in [from, to] (both optional). */
export function returnedLeaveDates(db: Db, employeeId: number, from?: IsoDate, to?: IsoDate): Set<IsoDate> {
  return new Set(effectiveReturns(db,
    eq(vacationStampDays.employeeId, employeeId),
    from ? gte(vacationStampDays.date, from) : undefined,
    to ? lte(vacationStampDays.date, to) : undefined,
  ).map(row => row.date))
}

/** The counting given-back days of the facility's employees, per employee (the hours account, actualTimeFor). */
export function returnedLeaveByEmployee(db: Db, facilityId: number): Map<number, Set<IsoDate>> {
  const ids = db.select({ id: employees.id }).from(employees).where(eq(employees.facilityId, facilityId))
  const result = new Map<number, Set<IsoDate>>()
  for (const row of effectiveReturns(db, inArray(vacationStampDays.employeeId, ids))) {
    result.set(row.employeeId, (result.get(row.employeeId) ?? new Set()).add(row.date))
  }
  return result
}

/**
 * The plan's Urlaub entries of days given back marked `leaveReturned` („Urlaub (zurückgegeben)“ in the plan, its print
 * and „Mein Dienstplan“); the entries and any release stay as they are, so nothing needs releasing again.
 */
export function markReturnedLeave<T extends { employeeId: number; date: IsoDate; kind: string; codeKey: string | null }>(
  db: Db, list: T[],
): (T & { leaveReturned?: true })[] {
  const isVacation = (entry: T) => entry.kind === 'code' && entry.codeKey === VACATION
  const vacation = list.filter(isVacation)
  if (vacation.length === 0) return list
  const dates = vacation.map(entry => entry.date).sort()
  const keys = returnedLeaveKeys(db, [...new Set(vacation.map(entry => entry.employeeId))], dates[0]!, dates.at(-1)!)
  if (keys.size === 0) return list
  return list.map(entry => (isVacation(entry) && keys.has(`${entry.employeeId}|${entry.date}`) ? { ...entry, leaveReturned: true as const } : entry))
}

/** The counting given-back days of several people in [from, to], as „employeeId|date“. */
export function returnedLeaveKeys(db: Db, employeeIds: readonly number[], from: IsoDate, to: IsoDate): Set<string> {
  if (employeeIds.length === 0) return new Set()
  return new Set(effectiveReturns(db,
    inArray(vacationStampDays.employeeId, [...employeeIds]), gte(vacationStampDays.date, from), lte(vacationStampDays.date, to),
  ).map(row => `${row.employeeId}|${row.date}`))
}

/**
 * The person's Urlaub days in [from, to] as the leave counts them: the plan's Urlaub entries without the days given
 * back. The one list the leave account, „Mein Urlaub“, the leave planning, the closure boxes and the forfeiture read.
 */
export function countedVacationDates(db: Db, employeeId: number, from: IsoDate, to: IsoDate): IsoDate[] {
  const returned = returnedLeaveDates(db, employeeId, from, to)
  return loadEntries(db, { employeeId, from, to, codeKey: VACATION }).map(entry => entry.date).filter(date => !returned.has(date))
}

/** Minutes of the closed records (what was stamped on the day); null without any. */
function closedMinutes(records: readonly { start: number; end: number | null }[]): number | null {
  const closed = records.filter(record => record.end !== null)
  return closed.length ? recordedMinutes(closed) : null
}

/**
 * The time page's hint of one day: stamped on a leave day planned as Urlaub, with what was done about it; null on any
 * other day. `stamped`: the minutes of the closed records, or the kept day credit once old stamps are gone (null when
 * neither; a kept credit of 0 is none). `inRange`: the day lies in [„Zeiterfassung ab“, today). A day given back that does
 * not count (no stamp any more, or out of the range) still shows – „counts: false“ with its cause – so it can be taken
 * back. `affects`: the return counts in the hours account (countedEntries); then the hint shows even when the day is no
 * leave workday any more (e.g. after a backdated contract change), so the stamps credited there stay visible and undoable.
 */
export function vacationStampOf(
  info: Parameters<typeof isLeaveWorkday>[0], date: IsoDate, dayEntries: readonly { kind: string; codeKey: string | null }[],
  stamped: number | null, row: typeof vacationStampDays.$inferSelect | undefined, inRange: boolean, affects = false,
): VacationStampDto | null {
  if (!dayEntries.some(entry => entry.kind === 'code' && entry.codeKey === VACATION)) return null
  const returned = row?.kind === 'returned'
  if (!isLeaveWorkday(info, date) && !(returned && affects)) return null
  const handled = { by: row ? row.userName : null, at: row ? row.at : null }
  if (stamped === null || !inRange) {
    if (!returned) return null
    return { minutes: stamped ?? 0, state: 'returned', counts: false, cause: inRange ? 'no_stamps' : 'out_of_range', ...handled }
  }
  return { minutes: stamped, state: row?.kind ?? 'open', counts: true, cause: null, ...handled }
}

/** The day's stamped minutes for the hint: its closed records, else the day credit kept for deleted stamps. */
function stampedMinutesOf(db: Db, employeeId: number, date: IsoDate): number | null {
  const records = db.select({ start: timeRecords.start, end: timeRecords.end }).from(timeRecords)
    .where(and(eq(timeRecords.employeeId, employeeId), eq(timeRecords.date, date))).all()
  return closedMinutes(records) ?? db.select({ minutes: timeDayCredits.minutes }).from(timeDayCredits)
    .where(and(eq(timeDayCredits.employeeId, employeeId), eq(timeDayCredits.date, date), gt(timeDayCredits.minutes, 0))).get()?.minutes ?? null
}

/** Leitung and Träger, never the own day of anyone but the Träger (as the stamping options, setStampingOptions). */
function assertMayHandle(db: Db, actor: SessionUser, facilityId: number, employeeId: number, right: 'employees.edit' | 'time.manage'): void {
  if (!can(actor.permissions, right)) throw new ServiceError(403, 'forbidden')
  const row = db.select({ id: employees.id }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.facilityId, facilityId))).get()
  if (!row) throw new ServiceError(404, 'employee_not_found')
  if (employeeId === actor.employeeId && !can(actor.permissions, 'users.providerAccounts')) throw new ServiceError(403, 'own_account')
}

/**
 * The day's hint as it stands now, for giving back or acknowledging: 400 vacation_stamp_out_of_range outside
 * [„Zeiterfassung ab“, today), 400 vacation_stamp_none when the day has no counting hint (no Urlaub, nothing stamped).
 */
function currentHint(db: Db, employeeId: number, date: IsoDate, today: IsoDate): VacationStampDto {
  const employee = loadEmployee(db, employeeId)!
  const from = activeTrackingFrom(db, employee.facilityId, today)
  if (from === null || date < from || date >= today) throw new ServiceError(400, 'vacation_stamp_out_of_range')
  const hint = vacationStampOf(employee.info, date, loadEntries(db, { employeeId, from: date, to: date }),
    stampedMinutesOf(db, employeeId, date), vacationStampRows(db, employeeId, date, date)[0], true)
  if (!hint) throw new ServiceError(400, 'vacation_stamp_none')
  return hint
}

/** „08.12.2026“ for the access log. */
const dayLabel = (date: IsoDate) => `${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`

/**
 * The plan cell's change log line (a released month only): „Urlaub“ → „Urlaub (zurückgegeben)“ and back. Only while
 * the cell still has its Urlaub (otherwise nothing in the plan changes).
 */
function logPlanLine(db: Db, actor: SessionUser, employeeId: number, date: IsoDate, returned: boolean, now: Date): void {
  const dayEntries = loadEntries(db, { employeeId, from: date, to: date })
  if (!dayEntries.some(entry => entry.kind === 'code' && entry.codeKey === VACATION)) return
  const facilityId = db.select({ facilityId: employees.facilityId }).from(employees).where(eq(employees.id, employeeId)).get()!.facilityId
  const cell = describeCellDetailed(dayEntries, {})
  const marked = `${cell} (zurückgegeben)`
  logChange(db, {
    facilityId, date, employeeId, field: 'entry', before: returned ? cell : marked, after: returned ? marked : cell,
    actorId: actor.id, now: now.toISOString(),
  })
}

/**
 * „Urlaubstag zurückgeben“: the day no longer counts as Urlaub – the leave of the year gets the day back (half a day on
 * 24/31 December where those weigh half), the hours account counts what was stamped instead of the daily target. Only
 * on a day of the range with the hint (closed records on a leave day planned as Urlaub); whoever may edit the person's
 * leave (employees.edit, as the entitlement), never the own day of anyone but the Träger. Logged in the access log and
 * – in a released month – in the change log.
 */
export function returnVacationDay(db: Db, actor: SessionUser, facilityId: number, employeeId: number, date: IsoDate, now: Date = new Date()): void {
  assertMayHandle(db, actor, facilityId, employeeId, 'employees.edit')
  const changed = db.transaction((tx) => {
    const hint = currentHint(tx, employeeId, date, nowInBerlin(now).date)
    if (hint.state === 'returned') return false
    const values = { kind: 'returned' as const, userId: actor.id, userName: actorName(tx, actor), at: now.toISOString() }
    tx.insert(vacationStampDays).values({ employeeId, date, ...values })
      .onConflictDoUpdate({ target: [vacationStampDays.employeeId, vacationStampDays.date], set: values }).run()
    logPlanLine(tx, actor, employeeId, date, true, now)
    return true
  })
  if (!changed) return
  logAccess(db, actor, {
    action: 'employee.change', subject: employeeSubject(db, employeeId), detail: `Urlaubstag ${dayLabel(date)} zurückgegeben`, always: true,
  }, now)
}

/**
 * „Rückgabe zurücknehmen“: the day counts as Urlaub again and its hint is open again (same right). Also for a return
 * that does not count any more (its stamps gone, outside the range). 404 when not given back.
 */
export function undoVacationReturn(db: Db, actor: SessionUser, facilityId: number, employeeId: number, date: IsoDate, now: Date = new Date()): void {
  assertMayHandle(db, actor, facilityId, employeeId, 'employees.edit')
  db.transaction((tx) => {
    const counted = returnedLeaveDates(tx, employeeId, date, date).has(date)
    const removed = tx.delete(vacationStampDays).where(and(
      eq(vacationStampDays.employeeId, employeeId), eq(vacationStampDays.date, date), eq(vacationStampDays.kind, 'returned'),
    )).run().changes
    if (removed === 0) throw new ServiceError(404, 'vacation_return_not_found')
    if (counted) logPlanLine(tx, actor, employeeId, date, false, now)
  })
  logAccess(db, actor, {
    action: 'employee.change', subject: employeeSubject(db, employeeId),
    detail: `Rückgabe des Urlaubstags ${dayLabel(date)} zurückgenommen`, always: true,
  }, now)
}

/**
 * „Zur Kenntnis genommen“: the day leaves „Offen für dich“, the hint on the time page stays (with who and when). Whoever
 * sees the person's Zeiterfassung (time.manage), never the own day of anyone but the Träger. A day already handled
 * stays as it is (also a second click at the same time). Logged in the access log.
 */
export function acknowledgeVacationStamp(db: Db, actor: SessionUser, facilityId: number, employeeId: number, date: IsoDate, now: Date = new Date()): void {
  assertMayHandle(db, actor, facilityId, employeeId, 'time.manage')
  const changed = db.transaction((tx) => {
    if (currentHint(tx, employeeId, date, nowInBerlin(now).date).state !== 'open') return false
    return tx.insert(vacationStampDays).values({
      employeeId, date, kind: 'acknowledged', userId: actor.id, userName: actorName(tx, actor), at: now.toISOString(),
    }).onConflictDoNothing().run().changes > 0
  })
  if (!changed) return
  logAccess(db, actor, {
    action: 'employee.change', subject: employeeSubject(db, employeeId),
    detail: `Urlaubstag ${dayLabel(date)} mit Stempelzeit zur Kenntnis genommen`, always: true,
  }, now)
}

/**
 * „Offen für dich“ of Leitung and Träger (time.manage in the active facility): the days with the hint not handled yet,
 * from „Zeiterfassung ab“ up to yesterday, oldest first (one query for all). A non-Träger's own days are left out (she
 * cannot handle them).
 */
export function openVacationStamps(db: Db, viewer: SessionUser, today: IsoDate): VacationStampItemDto[] {
  const facilityId = viewer.facilityId
  if (facilityId === null || !can(viewer.permissions, 'time.manage')) return []
  const from = activeTrackingFrom(db, facilityId, today)
  if (from === null) return []
  const own = can(viewer.permissions, 'users.providerAccounts') ? null : viewer.employeeId
  const rows = db.selectDistinct({
    id: timeRecords.id, employeeId: timeRecords.employeeId, date: timeRecords.date, start: timeRecords.start, end: timeRecords.end,
    name: employees.name,
  })
    .from(timeRecords)
    .innerJoin(employees, eq(employees.id, timeRecords.employeeId))
    .innerJoin(entries, and(eq(entries.employeeId, timeRecords.employeeId), eq(entries.date, timeRecords.date)))
    .innerJoin(absenceCodes, eq(absenceCodes.id, entries.absenceCodeId))
    .where(and(
      eq(employees.facilityId, facilityId), eq(absenceCodes.key, VACATION), isNotNull(timeRecords.end),
      gte(timeRecords.date, from), lt(timeRecords.date, today),
      own === null ? undefined : ne(timeRecords.employeeId, own),
    ))
    .orderBy(asc(timeRecords.date)).all()
  if (rows.length === 0) return []
  const handled = new Set(db.select({ employeeId: vacationStampDays.employeeId, date: vacationStampDays.date }).from(vacationStampDays)
    .where(and(inArray(vacationStampDays.employeeId, [...new Set(rows.map(row => row.employeeId))]), gte(vacationStampDays.date, from)))
    .all().map(row => `${row.employeeId}|${row.date}`))
  const days = Map.groupBy(rows.filter(row => !handled.has(`${row.employeeId}|${row.date}`)), row => `${row.employeeId}|${row.date}`)
  const people = new Map<number, ReturnType<typeof loadEmployee>>()
  const items: VacationStampItemDto[] = []
  for (const records of days.values()) {
    const { employeeId, date, name } = records[0]!
    if (!people.has(employeeId)) people.set(employeeId, loadEmployee(db, employeeId))
    const person = people.get(employeeId)
    if (!person || !isLeaveWorkday(person.info, date)) continue
    items.push({ employeeId, name, date, minutes: recordedMinutes(records) })
  }
  return items
}
