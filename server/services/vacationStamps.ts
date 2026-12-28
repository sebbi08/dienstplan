import { and, asc, eq, gte, inArray, isNotNull, lte, ne } from 'drizzle-orm'
import { VACATION } from '../../shared/domain/balance'
import { describeCellDetailed } from '../../shared/domain/describe'
import { can } from '../../shared/domain/permissions'
import { isLeaveWorkday } from '../../shared/domain/targets'
import { recordedMinutes } from '../../shared/domain/timeRecords'
import type { IsoDate } from '../../shared/domain/types'
import type { SessionUser, VacationStampDto, VacationStampItemDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { absenceCodes, employees, entries, timeRecords, vacationStampDays } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { employeeSubject, logAccess } from './accessLog'
import { activeTrackingFrom } from './appSettings'
import { logChange } from './changeLog'
import { actorName } from './formTemplates'
import { loadEmployee, loadEntries } from './queries'

/**
 * „An einem Urlaubstag gestempelt“ (docs/BETRIEB.md, approved 2026-12-28): closed time records on a day whose plan has
 * Urlaub on one of the person's leave days (isLeaveWorkday). For every employee, flexible or not. Whoever sees the
 * person's Zeiterfassung sees the hint on the day; Leitung and Träger find each such day in „Offen für dich“ until it is
 * handled: „Urlaubstag zurückgeben“ (the day uses no leave and counts what was stamped, the plan entry stays as it is, so
 * nothing needs releasing again; undone with „Rückgabe zurücknehmen“) or „Zur Kenntnis genommen“. One row per person
 * and day (vacation_stamp_days). A row whose day has no Urlaub in the plan any more is ignored everywhere (its Urlaub
 * entry is what it applies to) and stays stored: entering Urlaub there again brings the decision back.
 */

/** The handled days of one person in [from, to] (both optional). */
export function vacationStampRows(db: Db, employeeId: number, from?: IsoDate, to?: IsoDate) {
  return db.select().from(vacationStampDays).where(and(
    eq(vacationStampDays.employeeId, employeeId),
    from ? gte(vacationStampDays.date, from) : undefined,
    to ? lte(vacationStampDays.date, to) : undefined,
  )).orderBy(asc(vacationStampDays.date)).all()
}

/** The days whose Urlaub the person gave back, in [from, to] (both optional). */
export function returnedLeaveDates(db: Db, employeeId: number, from?: IsoDate, to?: IsoDate): Set<IsoDate> {
  return new Set(vacationStampRows(db, employeeId, from, to).filter(row => row.kind === 'returned').map(row => row.date))
}

/** The days given back of the facility's employees from `from` on, per employee (the hours account, actualTimeFor). */
export function returnedLeaveByEmployee(db: Db, facilityId: number, from: IsoDate): Map<number, Set<IsoDate>> {
  const rows = db.select({ employeeId: vacationStampDays.employeeId, date: vacationStampDays.date })
    .from(vacationStampDays).innerJoin(employees, eq(employees.id, vacationStampDays.employeeId))
    .where(and(eq(employees.facilityId, facilityId), eq(vacationStampDays.kind, 'returned'), gte(vacationStampDays.date, from))).all()
  const result = new Map<number, Set<IsoDate>>()
  for (const row of rows) result.set(row.employeeId, (result.get(row.employeeId) ?? new Set()).add(row.date))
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

/** The days given back of several people in [from, to], as „employeeId|date“. */
export function returnedLeaveKeys(db: Db, employeeIds: readonly number[], from: IsoDate, to: IsoDate): Set<string> {
  if (employeeIds.length === 0) return new Set()
  return new Set(db.select({ employeeId: vacationStampDays.employeeId, date: vacationStampDays.date }).from(vacationStampDays)
    .where(and(
      inArray(vacationStampDays.employeeId, [...employeeIds]), eq(vacationStampDays.kind, 'returned'),
      gte(vacationStampDays.date, from), lte(vacationStampDays.date, to),
    )).all().map(row => `${row.employeeId}|${row.date}`))
}

/**
 * The person's Urlaub days in [from, to] as the leave counts them: the plan's Urlaub entries without the days given
 * back. The one list the leave account, „Mein Urlaub“, the leave planning, the closure boxes and the forfeiture read.
 */
export function countedVacationDates(db: Db, employeeId: number, from: IsoDate, to: IsoDate): IsoDate[] {
  const returned = returnedLeaveDates(db, employeeId, from, to)
  return loadEntries(db, { employeeId, from, to, codeKey: VACATION }).map(entry => entry.date).filter(date => !returned.has(date))
}

/** Minutes of the closed records (what was stamped on the day). */
const closedMinutes = (records: readonly { start: number; end: number | null }[]) =>
  recordedMinutes(records.filter(record => record.end !== null))

/**
 * The time page's hint of one day: stamped (closed records) on a leave day planned as Urlaub, with what was done about
 * it; null on any other day. `row` is the day's stored decision, if any.
 */
export function vacationStampOf(
  info: Parameters<typeof isLeaveWorkday>[0], date: IsoDate, dayEntries: readonly { kind: string; codeKey: string | null }[],
  records: readonly { start: number; end: number | null }[], row: typeof vacationStampDays.$inferSelect | undefined,
): VacationStampDto | null {
  if (!records.some(record => record.end !== null)) return null
  if (!dayEntries.some(entry => entry.kind === 'code' && entry.codeKey === VACATION) || !isLeaveWorkday(info, date)) return null
  return {
    minutes: closedMinutes(records),
    state: row?.kind ?? 'open',
    by: row ? row.userName : null,
    at: row ? row.at : null,
  }
}

/** Leitung and Träger, never the own day of anyone but the Träger (as the stamping options, setStampingOptions). */
function assertMayHandle(db: Db, actor: SessionUser, facilityId: number, employeeId: number, right: 'employees.edit' | 'time.manage'): void {
  if (!can(actor.permissions, right)) throw new ServiceError(403, 'forbidden')
  const row = db.select({ id: employees.id }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.facilityId, facilityId))).get()
  if (!row) throw new ServiceError(404, 'employee_not_found')
  if (employeeId === actor.employeeId && !can(actor.permissions, 'users.providerAccounts')) throw new ServiceError(403, 'own_account')
}

/** The day's hint as it stands now, or 400 vacation_stamp_none when the day has none (no Urlaub, nothing stamped). */
function currentHint(db: Db, employeeId: number, date: IsoDate): VacationStampDto {
  const employee = loadEmployee(db, employeeId)!
  const records = db.select({ start: timeRecords.start, end: timeRecords.end }).from(timeRecords)
    .where(and(eq(timeRecords.employeeId, employeeId), eq(timeRecords.date, date))).all()
  const hint = vacationStampOf(employee.info, date, loadEntries(db, { employeeId, from: date, to: date }), records,
    vacationStampRows(db, employeeId, date, date)[0])
  if (!hint) throw new ServiceError(400, 'vacation_stamp_none')
  return hint
}

/** The plan cell's change log line (a released month only): „Urlaub“ → „Urlaub (zurückgegeben)“ and back. */
function logPlanLine(db: Db, actor: SessionUser, employeeId: number, date: IsoDate, returned: boolean, now: Date): void {
  const facilityId = db.select({ facilityId: employees.facilityId }).from(employees).where(eq(employees.id, employeeId)).get()!.facilityId
  const cell = describeCellDetailed(loadEntries(db, { employeeId, from: date, to: date }), {})
  const marked = `${cell} (zurückgegeben)`
  logChange(db, {
    facilityId, date, employeeId, field: 'entry', before: returned ? cell : marked, after: returned ? marked : cell,
    actorId: actor.id, now: now.toISOString(),
  })
}

/**
 * „Urlaubstag zurückgeben“: the day no longer counts as Urlaub – the leave of the year gets the day back (half a day on
 * 24/31 December where those weigh half), the hours account counts what was stamped instead of the daily target. Only
 * on a day with the hint (closed records on a leave day planned as Urlaub, 400 vacation_stamp_none); whoever may edit
 * the person's leave (employees.edit, as the entitlement), never the own day of anyone but the Träger. Logged in the
 * access log and – in a released month – in the plan's change log.
 */
export function returnVacationDay(db: Db, actor: SessionUser, facilityId: number, employeeId: number, date: IsoDate, now: Date = new Date()): void {
  assertMayHandle(db, actor, facilityId, employeeId, 'employees.edit')
  db.transaction((tx) => {
    const hint = currentHint(tx, employeeId, date)
    if (hint.state === 'returned') return
    const values = { kind: 'returned' as const, userId: actor.id, userName: actorName(tx, actor), at: now.toISOString() }
    tx.insert(vacationStampDays).values({ employeeId, date, ...values })
      .onConflictDoUpdate({ target: [vacationStampDays.employeeId, vacationStampDays.date], set: values }).run()
    logPlanLine(tx, actor, employeeId, date, true, now)
  })
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, employeeId), detail: 'Urlaubstag zurückgegeben', always: true })
}

/** „Rückgabe zurücknehmen“: the day counts as Urlaub again and its hint is open again (same right). 404 when not given back. */
export function undoVacationReturn(db: Db, actor: SessionUser, facilityId: number, employeeId: number, date: IsoDate, now: Date = new Date()): void {
  assertMayHandle(db, actor, facilityId, employeeId, 'employees.edit')
  db.transaction((tx) => {
    const removed = tx.delete(vacationStampDays).where(and(
      eq(vacationStampDays.employeeId, employeeId), eq(vacationStampDays.date, date), eq(vacationStampDays.kind, 'returned'),
    )).run().changes
    if (removed === 0) throw new ServiceError(404, 'vacation_return_not_found')
    logPlanLine(tx, actor, employeeId, date, false, now)
  })
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, employeeId), detail: 'Rückgabe eines Urlaubstags zurückgenommen', always: true })
}

/**
 * „Zur Kenntnis genommen“: the day leaves „Offen für dich“, the hint on the time page stays (with who and when). Whoever
 * sees the person's Zeiterfassung (time.manage), never the own day of anyone but the Träger. A day already given back
 * stays given back.
 */
export function acknowledgeVacationStamp(db: Db, actor: SessionUser, facilityId: number, employeeId: number, date: IsoDate, now: Date = new Date()): void {
  assertMayHandle(db, actor, facilityId, employeeId, 'time.manage')
  const hint = currentHint(db, employeeId, date)
  if (hint.state !== 'open') return
  db.insert(vacationStampDays).values({
    employeeId, date, kind: 'acknowledged', userId: actor.id, userName: actorName(db, actor), at: now.toISOString(),
  }).run()
}

/**
 * „Offen für dich“ of Leitung and Träger (time.manage in the active facility): the days with the hint not handled yet,
 * from „Zeiterfassung ab“ up to today, oldest first. A non-Träger's own days are left out (she cannot handle them).
 */
export function openVacationStamps(db: Db, viewer: SessionUser, today: IsoDate): VacationStampItemDto[] {
  const facilityId = viewer.facilityId
  if (facilityId === null || !can(viewer.permissions, 'time.manage')) return []
  const from = activeTrackingFrom(db, facilityId, today)
  if (from === null) return []
  const own = can(viewer.permissions, 'users.providerAccounts') ? null : viewer.employeeId
  const candidates = db.selectDistinct({ employeeId: timeRecords.employeeId, date: timeRecords.date, name: employees.name })
    .from(timeRecords)
    .innerJoin(employees, eq(employees.id, timeRecords.employeeId))
    .innerJoin(entries, and(eq(entries.employeeId, timeRecords.employeeId), eq(entries.date, timeRecords.date)))
    .innerJoin(absenceCodes, eq(absenceCodes.id, entries.absenceCodeId))
    .where(and(
      eq(employees.facilityId, facilityId), eq(absenceCodes.key, VACATION), isNotNull(timeRecords.end),
      gte(timeRecords.date, from), lte(timeRecords.date, today),
      own === null ? undefined : ne(timeRecords.employeeId, own),
    ))
    .orderBy(asc(timeRecords.date)).all()
  if (candidates.length === 0) return []
  const handled = new Set(db.select({ employeeId: vacationStampDays.employeeId, date: vacationStampDays.date }).from(vacationStampDays)
    .where(and(inArray(vacationStampDays.employeeId, [...new Set(candidates.map(row => row.employeeId))]), gte(vacationStampDays.date, from)))
    .all().map(row => `${row.employeeId}|${row.date}`))
  const people = new Map<number, ReturnType<typeof loadEmployee>>()
  const items: VacationStampItemDto[] = []
  for (const row of candidates) {
    if (handled.has(`${row.employeeId}|${row.date}`)) continue
    if (!people.has(row.employeeId)) people.set(row.employeeId, loadEmployee(db, row.employeeId))
    const person = people.get(row.employeeId)
    if (!person || !isLeaveWorkday(person.info, row.date)) continue
    const records = db.select({ start: timeRecords.start, end: timeRecords.end }).from(timeRecords)
      .where(and(eq(timeRecords.employeeId, row.employeeId), eq(timeRecords.date, row.date))).all()
    items.push({ employeeId: row.employeeId, name: row.name, date: row.date, minutes: closedMinutes(records) })
  }
  return items
}
