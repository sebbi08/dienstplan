import { and, eq, getTableName, gte, inArray, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import { daysInMonth, parseIsoDate, toIsoDate } from '../../shared/domain/dates'
import { creditedDayMinutes, dayCreditedMinutes } from '../../shared/domain/stamping'
import { addMonths } from '../../shared/domain/visits'
import type { RetentionSettings } from '../../shared/domain/retention'
import type { IsoDate } from '../../shared/domain/types'
import type { Db } from '../db/client'
import {
  changeLog, childAttendanceChanges, childAttendanceDays, childAttendanceMonths, children, employees, forms,
  groupBookChanges, groupDayNotes, groupWeekNotes, groups, hygieneTicks, offlineStamps, teamMeetings, timeDayCredits, timeDayNotes, timeRecordChanges, timeRecords,
} from '../db/schema'
import { loadEmployees, loadEntries } from './queries'
import { loadTimeRecords } from './timeTracking'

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
 *   The stamps count in the hours account while the time tracking is on, so before they go, each day keeps only the
 *   minutes it counted (time_day_credits, keepDayCredits; no times, corrections, notes or sources): balances stay as they were.
 *   A child or employee with a Sperrvermerk is left out of both: their rows stay (and are not counted) until it is lifted.
 * - `teamMeetings` – Teamsitzungen by the meeting day: the minutes (a form) with the meeting and its participants.
 * - `groupBook` – Gruppenbuch of the facility's groups: the week themes (by the week's Monday), the day texts and the
 *   change log.
 * - `hygiene` – Hygieneplan: the ticks (who did which task when), by the day they were done; Bereiche and tasks stay.
 */
export const OLD_ROW_KINDS = ['attendance', 'staffTime', 'teamMeetings', 'groupBook', 'hygiene'] as const
export type OldRowKind = typeof OLD_ROW_KINDS[number]

/** The setting holding each kind's years. */
export const OLD_ROW_YEARS: Record<OldRowKind, keyof RetentionSettings & `${string}Years`> = {
  attendance: 'attendanceYears', staffTime: 'staffTimeYears', teamMeetings: 'teamMeetingYears', groupBook: 'groupBookYears', hygiene: 'hygieneYears',
}

/**
 * Rows of one table: `date` an ISO date (or, `monthly`, a YYYY-MM month), `scope` the facility's rows of the kind.
 * `remove` deletes differently than by the rows themselves (a meeting goes with its form, the table `removes`).
 */
interface RowSet {
  table: SQLiteTable
  date: SQLiteColumn
  monthly?: true
  scope: (facilityId: number, today: IsoDate) => SQL
  remove?: (tx: Db, where: SQL) => number
  removes?: SQLiteTable
}

/**
 * Children of the facility not archived (childStatus): a Vormerkung never is, the others until their leaving day. Not a
 * child with a Sperrvermerk (Art. 18 DSGVO): its rows stay until the Träger lifts the mark.
 */
const childrenThere = (facilityId: number, today: IsoDate) => sql`(SELECT ${children.id} FROM ${children} WHERE ${children.facilityId} = ${facilityId}
  AND ${children.restrictedOn} IS NULL AND (${children.admissionStatus} = 'waitlist' OR ${children.leftOn} IS NULL OR ${children.leftOn} >= ${today}))`
/** Employees who have not left before today, of the facility (or of any, `facilityId` null); not one with a Sperrvermerk. */
const employeesThere = (facilityId: number | null, today: IsoDate) => sql`(SELECT ${employees.id} FROM ${employees} WHERE
  ${employees.restrictedOn} IS NULL AND (${employees.leftOn} IS NULL OR ${employees.leftOn} >= ${today})${facilityId === null ? sql`` : sql` AND ${employees.facilityId} = ${facilityId}`})`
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
    removes: forms,
    remove: (tx, where) => tx.delete(forms).where(inArray(forms.id, tx.select({ id: teamMeetings.formId }).from(teamMeetings).where(where))).run().changes,
  }],
  groupBook: [
    { table: groupWeekNotes, date: groupWeekNotes.weekStart, scope: f => among(groupWeekNotes.groupId, groupsOf(f)) },
    { table: groupDayNotes, date: groupDayNotes.date, scope: f => among(groupDayNotes.groupId, groupsOf(f)) },
    { table: groupBookChanges, date: groupBookChanges.date, scope: f => among(groupBookChanges.groupId, groupsOf(f)) },
  ],
  hygiene: [{ table: hygieneTicks, date: hygieneTicks.doneOn, scope: f => eq(hygieneTicks.facilityId, f) }],
}

/** The tables the kind deletes from (the foreign key check looks at what points at them, referencingTables). */
export function oldRowTables(kind: OldRowKind): string[] {
  return ROW_SETS[kind].map(set => getTableName(set.removes ?? set.table))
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
 * transaction of the caller. Zeiterfassung keeps what each day counted in the hours account first (keepDayCredits).
 */
export function deleteOldMonth(tx: Db, kind: OldRowKind, facilityId: number, month: string, today: IsoDate): number {
  const remove = () => ROW_SETS[kind].reduce((changed, set) => {
    const where = and(set.scope(facilityId, today), inMonth(set, month))!
    return changed + (set.remove ? set.remove(tx, where) : tx.delete(set.table).where(where).run().changes)
  }, 0)
  if (kind === 'staffTime') keepDayCredits(tx, facilityId, month, today)
  return remove()
}

/**
 * Keeps, per person and day of the month with stamps, what the day counted in the hours account (time_day_credits): the
 * same creditedDayMinutes actualTimeFor gives it – the records with the day's home office (for „Flexible Arbeitszeit“
 * without it on a stamped day), the person's break mode –
 * whether or not the time tracking counts the day today. actualTimeFor reads the credit in place of the records, so every
 * balance (Stand heute, months, years, exports) stays as it was, also after „Zeiterfassung ab“, „Stundenkonto ab“ or the
 * home facility changes. A day credited before (a record entered on it later) adds the new records' minutes.
 */
function keepDayCredits(tx: Db, facilityId: number, month: string, today: IsoDate): void {
  const from = `${month}-01`
  const to = lastDayOf(month)
  const stamped = tx.selectDistinct({ id: timeRecords.employeeId }).from(timeRecords)
    .where(and(among(timeRecords.employeeId, employeesThere(facilityId, today)), gte(timeRecords.date, from), lte(timeRecords.date, to))).all()
    .map(row => row.id)
  if (stamped.length === 0) return
  const people = new Map(loadEmployees(tx, facilityId).map(employee => [employee.id, employee]))
  for (const employeeId of stamped) {
    const mode = people.get(employeeId)?.breakMode ?? 'stamp'
    // „Flexible Arbeitszeit“: a stamped day without the plan's home office, as actualTimeFor counts it.
    const flexible = people.get(employeeId)?.flexibleHours ?? false
    const entriesByDate = Map.groupBy(loadEntries(tx, { employeeId, from, to }), entry => entry.date)
    const kept = new Map(tx.select({ date: timeDayCredits.date, minutes: timeDayCredits.minutes }).from(timeDayCredits)
      .where(and(eq(timeDayCredits.employeeId, employeeId), gte(timeDayCredits.date, from), lte(timeDayCredits.date, to))).all()
      .map(row => [row.date, row.minutes]))
    for (const [date, records] of Map.groupBy(loadTimeRecords(tx, { employeeId, from, to }), record => record.date)) {
      const before = kept.get(date)
      const minutes = before === undefined
        ? creditedDayMinutes(records, entriesByDate.get(date) ?? [], mode, flexible)
        : before + dayCreditedMinutes(records, [], mode)
      tx.insert(timeDayCredits).values({ employeeId, date, minutes })
        .onConflictDoUpdate({ target: [timeDayCredits.employeeId, timeDayCredits.date], set: { minutes } }).run()
    }
  }
}

/** The last day of `month` (YYYY-MM). */
function lastDayOf(month: string): IsoDate {
  const { year, month: number } = parseIsoDate(`${month}-01`)
  return toIsoDate(year, number, daysInMonth(year, number))
}
