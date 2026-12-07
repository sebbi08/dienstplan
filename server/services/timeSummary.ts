import { daysInMonth, toIsoDate } from '../../shared/domain/dates'
import { can, type PermissionKey } from '../../shared/domain/permissions'
import { monthDelta, monthSpanUntil } from '../../shared/domain/timeSummary'
import type { IsoDate, Minutes } from '../../shared/domain/types'
import type { SessionUser, TimeDayDto, TimePageDto, TimeSummaryDto, TimeSummaryLeaveDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { ServiceError } from '../lib/errors'
import { balanceTodayUntil, computeBalances } from './balances'
import { getLeaveAccount, monthLeave } from './leave'
import { loadEmployee } from './queries'
import { actualTimeFor, getTimeMonth, type ActualTimeOf } from './timeTracking'

/**
 * The leave numbers of the box „Übersicht“ follow the leave pages: whoever may see the leave overview (leave.overview),
 * and everybody their own; never the tablet.
 */
export function seesLeaveOf(
  viewer: Pick<SessionUser, 'role' | 'employeeId'> & { permissions: ReadonlySet<PermissionKey> }, employeeId: number,
): boolean {
  if (viewer.role === 'terminal') return false
  return can(viewer.permissions, 'leave.overview') || viewer.employeeId === employeeId
}

/** The leave account of the year with the Urlaub of the month (both as the leave account counts it). */
function summaryLeave(db: Db, employeeId: number, year: number, month: number, today: IsoDate): TimeSummaryLeaveDto {
  const { account, hasEntitlement, closureOnly } = getLeaveAccount(db, employeeId, year, today)
  const inMonth = monthLeave(db, employeeId, year, month, today)
  return {
    year, hasEntitlement,
    entitlement: account.entitlement, carriedOver: account.carriedOver, extraDays: account.extraDays, available: account.available,
    takenInMonth: inMonth.taken, plannedInMonth: inMonth.planned,
    closureOnly,
  }
}

/**
 * „Übersicht“ of one person and month (callers have checked the person belongs to the facility): the hours account
 * „Stand heute“ (as the employee list), the month's Ist − Soll from the sheet's own days up to the same day (null
 * without a counted day) and – only `withLeave` – the leave. `actualOf` is the sheet's, so the time records load once.
 */
export function getTimeSummary(
  db: Db, facilityId: number, employeeId: number, year: number, month: number, today: IsoDate,
  days: readonly TimeDayDto[], withLeave: boolean, actualOf: ActualTimeOf = actualTimeFor(db, facilityId, today),
): TimeSummaryDto {
  const employee = loadEmployee(db, employeeId)
  if (!employee || employee.facilityId !== facilityId) throw new ServiceError(404, 'employee_not_found')
  const monthEnd = toIsoDate(year, month, daysInMonth(year, month))
  const [balance] = computeBalances(db, facilityId, [employee], monthEnd, today, actualOf)
  const balanceUntil = balanceTodayUntil(db, facilityId, today)
  const delta = monthDelta(days, monthSpanUntil(year, month, balanceUntil))
  return {
    balance: balance!.today,
    balanceUntil,
    monthDelta: delta,
    monthUntil: delta === null ? null : monthSpanUntil(year, month, balanceUntil),
    leave: withLeave ? summaryLeave(db, employeeId, year, month, today) : null,
  }
}

/** The time page's answer: the sheet (getTimeMonth) and its box „Übersicht“, the facility's time records loaded once. */
export function getTimePage(
  db: Db, facilityId: number, employeeId: number, year: number, month: number, today: IsoDate,
  nowMinutes: Minutes | undefined, showsProtected: boolean, withLeave: boolean,
): TimePageDto {
  const actualOf = actualTimeFor(db, facilityId, today)
  const sheet = getTimeMonth(db, facilityId, employeeId, year, month, today, nowMinutes, showsProtected, actualOf)
  return { ...sheet, summary: getTimeSummary(db, facilityId, employeeId, year, month, today, sheet.days, withLeave, actualOf) }
}
