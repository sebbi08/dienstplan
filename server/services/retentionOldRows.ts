import { and, eq, gte, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import { daysInMonth, parseIsoDate, toIsoDate } from '../../shared/domain/dates'
import { addMonths } from '../../shared/domain/visits'
import type { RetentionSettings } from '../../shared/domain/retention'
import type { IsoDate } from '../../shared/domain/types'
import type { Db } from '../db/client'
import {
  balanceAdjustments, changeLog, childAttendanceChanges, childAttendanceDays, childAttendanceMonths, children, employees, forms,
  groupBookChanges, groupDayNotes, groupWeekNotes, groups, offlineStamps, teamMeetings, timeDayNotes, timeRecordChanges, timeRecords,
} from '../db/schema'
import { computeBalances } from './balances'
import { loadEmployees } from './queries'

/**
 * Löschfristen for data that no leaving day ever makes due (user decision 2026-12-14, GDPR audit item 7): the rows of
 * children and employees still there, per facility, whole years after the end of the calendar month of their date
 * (shared/domain/retention.ts oldRowsBefore). Nothing is deleted by itself: the Träger deletes them under Mehr →
 * Datenschutz & Löschen → „Jetzt löschbar“ (server/services/retentionOverview.ts), one month per transaction.
 *
 * - `attendance` – Anwesenheiten of children not archived (the archived ones go with their record): the days with their
 *   stays and pick-up persons, announced pick-ups and meals ticked by hand (they hang on the day), the change log of the
 *   attendance and the month remarks (by their month).
 * - `staffTime` – Zeiterfassung of employees who have not left (those who left go with their category „Zeitdaten“):
 *   stamps (time_records), their corrections (time_record_changes), the notes of the time page, the tablet's offline
 *   stamps (of such an employee, or of nobody known, by the tablet's facility) and the plan's change log (change_log, its
 *   rows of such an employee or of the day's notes). Not the plan entries („Dienstplan“), „im Dienst erkrankt“, the
 *   bookings, the weekly hours or the leave: they make the hours account and the leave account, which must not change.
 *   The stamps count in the hours account while the time tracking is on, so deleting them books the difference
 *   („Ausgleich für gelöschte Stempelzeiten“, one booking per person, compensateBalances): the balance stays as it was.
 * - `teamMeetings` – Teamsitzungen by the meeting day: the minutes (a form) with the meeting and its participants.
 * - `groupBook` – Gruppenbuch of the facility's groups: the week themes (by the week's Monday), the day texts and the
 *   change log.
 */
export const OLD_ROW_KINDS = ['attendance', 'staffTime', 'teamMeetings', 'groupBook'] as const
export type OldRowKind = typeof OLD_ROW_KINDS[number]

/** The setting holding each kind's years. */
export const OLD_ROW_YEARS: Record<OldRowKind, keyof RetentionSettings & `${string}Years`> = {
  attendance: 'attendanceYears', staffTime: 'staffTimeYears', teamMeetings: 'teamMeetingYears', groupBook: 'groupBookYears',
}

/** The reason of the booking that keeps the hours account when stamps are deleted (one per person, added up). */
export const TIME_PURGE_REASON = 'Ausgleich für gelöschte Stempelzeiten (Löschfrist)'

/**
 * Rows of one table: `date` an ISO date (or, `monthly`, a YYYY-MM month), `scope` the facility's rows of the kind.
 * `remove` deletes differently than by the rows themselves (a meeting goes with its form).
 */
interface RowSet {
  table: SQLiteTable
  date: SQLiteColumn
  monthly?: true
  scope: (facilityId: number, today: IsoDate) => SQL
  remove?: (tx: Db, where: SQL) => number
}

/** Children of the facility not archived (childStatus): a Vormerkung never is, the others until their leaving day. */
const childrenThere = (facilityId: number, today: IsoDate) => sql`(SELECT ${children.id} FROM ${children} WHERE ${children.facilityId} = ${facilityId}
  AND (${children.admissionStatus} = 'waitlist' OR ${children.leftOn} IS NULL OR ${children.leftOn} >= ${today}))`
/** Employees who have not left before today, of the facility (or of any, `facilityId` null). */
const employeesThere = (facilityId: number | null, today: IsoDate) => sql`(SELECT ${employees.id} FROM ${employees} WHERE
  (${employees.leftOn} IS NULL OR ${employees.leftOn} >= ${today})${facilityId === null ? sql`` : sql` AND ${employees.facilityId} = ${facilityId}`})`
const groupsOf = (facilityId: number) => sql`(SELECT ${groups.id} FROM ${groups} WHERE ${groups.facilityId} = ${facilityId})`
const among = (column: SQLiteColumn, ids: SQL) => sql`${column} IN ${ids}`

const ROW_SETS: Record<OldRowKind, readonly RowSet[]> = {
  attendance: [
    { table: childAttendanceDays, date: childAttendanceDays.date, scope: (f, today) => among(childAttendanceDays.childId, childrenThere(f, today)) },
    { table: childAttendanceChanges, date: childAttendanceChanges.date, scope: (f, today) => among(childAttendanceChanges.childId, childrenThere(f, today)) },
    { table: childAttendanceMonths, date: childAttendanceMonths.month, monthly: true, scope: (f, today) => among(childAttendanceMonths.childId, childrenThere(f, today)) },
  ],
  staffTime: [
    { table: timeRecords, date: timeRecords.date, scope: (f, today) => among(timeRecords.employeeId, employeesThere(f, today)) },
    { table: timeRecordChanges, date: timeRecordChanges.date, scope: (f, today) => among(timeRecordChanges.employeeId, employeesThere(f, today)) },
    { table: timeDayNotes, date: timeDayNotes.date, scope: (f, today) => among(timeDayNotes.employeeId, employeesThere(f, today)) },
    {
      table: offlineStamps, date: offlineStamps.date,
      scope: (f, today) => or(among(offlineStamps.employeeId, employeesThere(f, today)), and(isNull(offlineStamps.employeeId), eq(offlineStamps.facilityId, f)))!,
    },
    {
      table: changeLog, date: changeLog.date,
      scope: (f, today) => and(eq(changeLog.facilityId, f), or(isNull(changeLog.employeeId), among(changeLog.employeeId, employeesThere(null, today))))!,
    },
  ],
  teamMeetings: [{
    table: teamMeetings, date: teamMeetings.date, scope: f => eq(teamMeetings.facilityId, f),
    // The minutes are a form: deleting it deletes the meeting and its participants (foreign keys).
    remove: (tx, where) => tx.delete(forms).where(inArray(forms.id, tx.select({ id: teamMeetings.formId }).from(teamMeetings).where(where))).run().changes,
  }],
  groupBook: [
    { table: groupWeekNotes, date: groupWeekNotes.weekStart, scope: f => among(groupWeekNotes.groupId, groupsOf(f)) },
    { table: groupDayNotes, date: groupDayNotes.date, scope: f => among(groupDayNotes.groupId, groupsOf(f)) },
    { table: groupBookChanges, date: groupBookChanges.date, scope: f => among(groupBookChanges.groupId, groupsOf(f)) },
  ],
}

/** The rows of `set` dated before `before` (a monthly column: of a month before its month). */
const olderThan = (set: RowSet, before: IsoDate) => lt(set.date, set.monthly ? before.slice(0, 7) : before)

/** The rows of `set` dated in `month` (YYYY-MM). */
function inMonth(set: RowSet, month: string): SQL {
  if (set.monthly) return eq(set.date, month)
  return and(gte(set.date, `${month}-01`), lt(set.date, addMonths(`${month}-01`, 1)))!
}

/**
 * The facility's rows of the kind dated before `before`: how many, and their months (YYYY-MM, oldest first). The
 * overview lists the kind while there is one.
 */
export function oldRowsOf(db: Db, kind: OldRowKind, facilityId: number, before: IsoDate, today: IsoDate): { count: number; months: string[] } {
  let count = 0
  const months = new Set<string>()
  for (const set of ROW_SETS[kind]) {
    const where = and(set.scope(facilityId, today), olderThan(set, before))
    const rows = db.select({ month: sql<string>`substr(${set.date}, 1, 7)`, count: sql<number>`count(*)` }).from(set.table).where(where)
      .groupBy(sql`substr(${set.date}, 1, 7)`).all()
    for (const row of rows) {
      count += row.count
      months.add(row.month)
    }
  }
  return { count, months: [...months].sort() }
}

/**
 * Deletes the facility's rows of the kind in `month` (one the overview found due); answers how many. Inside a
 * transaction of the caller. Zeiterfassung keeps the hours account (compensateBalances).
 */
export function deleteOldMonth(tx: Db, kind: OldRowKind, facilityId: number, month: string, today: IsoDate): number {
  const remove = () => ROW_SETS[kind].reduce((changed, set) => {
    const where = and(set.scope(facilityId, today), inMonth(set, month))!
    return changed + (set.remove ? set.remove(tx, where) : tx.delete(set.table).where(where).run().changes)
  }, 0)
  if (kind !== 'staffTime') return remove()
  return compensateBalances(tx, facilityId, month, today, remove)
}

/**
 * Runs `remove` (the month's Zeiterfassung) and books what it took from each person's hours account: the stamps of a day
 * count while the facility's time tracking is on (actualTimeFor). The difference of „Stand heute“ before and after goes
 * into one booking per person (TIME_PURGE_REASON, added up, dated the last deleted month's last day), so the balance of
 * every day after it stays as it was. Answers what `remove` answers.
 */
function compensateBalances(tx: Db, facilityId: number, month: string, today: IsoDate, remove: () => number): number {
  const stamped = new Set(tx.selectDistinct({ id: timeRecords.employeeId }).from(timeRecords)
    .where(and(among(timeRecords.employeeId, employeesThere(facilityId, today)), inMonth(ROW_SETS.staffTime[0]!, month))).all()
    .map(row => row.id))
  const staff = stamped.size > 0 ? loadEmployees(tx, facilityId).filter(employee => stamped.has(employee.id)) : []
  const balances = () => new Map(computeBalances(tx, facilityId, staff, today, today).map(balance => [balance.employeeId, balance.today]))
  const before = staff.length > 0 ? balances() : new Map<number, number>()
  const changed = remove()
  if (staff.length === 0) return changed
  const after = balances()
  const lastDay = lastDayOf(month)
  for (const [employeeId, minutes] of before) {
    const lost = minutes - (after.get(employeeId) ?? minutes)
    if (lost !== 0) bookCompensation(tx, employeeId, lost, lastDay)
  }
  return changed
}

/** The last day of `month` (YYYY-MM). */
function lastDayOf(month: string): IsoDate {
  const { year, month: number } = parseIsoDate(`${month}-01`)
  return toIsoDate(year, number, daysInMonth(year, number))
}

/** Adds `minutes` to the person's compensation booking (created on first use), dated `date` if that is later. */
function bookCompensation(tx: Db, employeeId: number, minutes: number, date: IsoDate): void {
  const row = tx.select().from(balanceAdjustments)
    .where(and(eq(balanceAdjustments.employeeId, employeeId), eq(balanceAdjustments.reason, TIME_PURGE_REASON), eq(balanceAdjustments.paidOut, false)))
    .orderBy(balanceAdjustments.id).limit(1).get()
  if (!row) {
    tx.insert(balanceAdjustments).values({ employeeId, date, minutes, reason: TIME_PURGE_REASON }).run()
    return
  }
  tx.update(balanceAdjustments).set({ minutes: row.minutes + minutes, date: row.date > date ? row.date : date })
    .where(eq(balanceAdjustments.id, row.id)).run()
}
