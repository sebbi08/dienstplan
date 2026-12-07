import { daysInMonth, toIsoDate } from '../../shared/domain/dates'
import { can, type PermissionKey } from '../../shared/domain/permissions'
import { monthDelta, monthSpanUntil } from '../../shared/domain/timeSummary'
import type { IsoDate, Minutes } from '../../shared/domain/types'
import type { SessionUser, TimeDayDto, TimePageDto, TimeSummaryDto, TimeSummaryLeaveDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { ServiceError } from '../lib/errors'
import { balanceTodayUntil, computeBalances } from './balances'
import { getLeaveAccount, monthLeave } from './leave'
import { loadEmployees } from './queries'
import { getTimeMonth } from './timeTracking'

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
 * „Übersicht“ of one person and month: the hours account „Stand heute“ (as the employee list), the month's Ist − Soll
 * from the sheet's own days up to the same day (so the sheet adds up to it) and – only `withLeave` – the leave.
 */
export function getTimeSummary(
  db: Db, facilityId: number, employeeId: number, year: number, month: number, today: IsoDate,
  days: readonly TimeDayDto[], withLeave: boolean,
): TimeSummaryDto {
  const employee = loadEmployees(db, facilityId).find(candidate => candidate.id === employeeId)
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  const monthEnd = toIsoDate(year, month, daysInMonth(year, month))
  const [balance] = computeBalances(db, facilityId, [employee], monthEnd, today)
  const balanceUntil = balanceTodayUntil(db, facilityId, today)
  const monthUntil = monthSpanUntil(year, month, balanceUntil)
  return {
    balance: balance!.today,
    balanceUntil,
    monthDelta: monthDelta(days, monthUntil),
    monthUntil,
    leave: withLeave ? summaryLeave(db, employeeId, year, month, today) : null,
  }
}

/** The time page's answer: the sheet (getTimeMonth) and its box „Übersicht“. */
export function getTimePage(
  db: Db, facilityId: number, employeeId: number, year: number, month: number, today: IsoDate,
  nowMinutes: Minutes | undefined, showsProtected: boolean, withLeave: boolean,
): TimePageDto {
  const sheet = getTimeMonth(db, facilityId, employeeId, year, month, today, nowMinutes, showsProtected)
  return { ...sheet, summary: getTimeSummary(db, facilityId, employeeId, year, month, today, sheet.days, withLeave) }
}
