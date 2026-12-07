import { eq, inArray, min } from 'drizzle-orm'
import { balanceUntil } from '../../shared/domain/balance'
import { addDays, daysInMonth, parseIsoDate, toIsoDate } from '../../shared/domain/dates'
import { balanceNotSetUp, isEmployedInRange, weeklyMinutesOn } from '../../shared/domain/targets'
import type { IsoDate } from '../../shared/domain/types'
import type { BalanceDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { balanceAdjustments, employees, entries } from '../db/schema'
import { activeTrackingFrom } from './appSettings'
import { groupByEmployee, loadEmployees, loadEntries, type EmployeeRecord } from './queries'
import { actualTimeFor, type ActualTimeOf } from './timeTracking'

/** The last day whose delta „Stand heute“ counts: with time tracking today is not finished yet, so yesterday. */
export function balanceTodayUntil(db: Db, facilityId: number, today: IsoDate): IsoDate {
  return activeTrackingFrom(db, facilityId, today) !== null ? addDays(today, -1) : today
}

export function computeBalances(
  db: Db, facilityId: number, staff: EmployeeRecord[], monthEnd: IsoDate, today: IsoDate,
  actualOf: ActualTimeOf = actualTimeFor(db, facilityId, today),
): BalanceDto[] {
  const { year, month } = parseIsoDate(monthEnd)
  const previousMonthEnd = addDays(toIsoDate(year, month, 1), -1)
  // Only the given staff's entries and bookings are loaded.
  const employeeIds = staff.map(employee => employee.id)
  const byEmployee = groupByEmployee(loadEntries(db, { employeeIds }))
  const adjustments = db.select().from(balanceAdjustments).where(inArray(balanceAdjustments.employeeId, employeeIds)).all()
  const todayUntil = balanceTodayUntil(db, facilityId, today)
  return staff.map((employee) => {
    const own = byEmployee.get(employee.id) ?? []
    const ownAdjustments = adjustments.filter(a => a.employeeId === employee.id)
    const actual = actualOf(employee.id)
    // Bookings dated today already count in "Stand heute", even when the day deltas stop at yesterday.
    const todaysBookings = todayUntil === today
      ? 0
      : ownAdjustments.filter(a => a.date === today).reduce((sum, a) => sum + a.minutes, 0)
    return {
      employeeId: employee.id,
      name: employee.name,
      weeklyMinutes: weeklyMinutesOn(employee.info, today) ?? weeklyMinutesOn(employee.info, monthEnd),
      today: balanceUntil(employee.info, own, ownAdjustments, todayUntil, actual) + todaysBookings,
      monthEnd: balanceUntil(employee.info, own, ownAdjustments, monthEnd, actual),
      previousMonthEnd: balanceUntil(employee.info, own, ownAdjustments, previousMonthEnd, actual),
    }
  })
}

/**
 * The person's own views say „Stundenkonto noch nicht eingerichtet“ instead of the balance (targets.ts balanceNotSetUp):
 * no „Stundenkonto ab“ while the weekly hours started before the facility's plan – its earliest entry of any of its
 * employees. The Leitung's views keep the number.
 */
export function ownBalanceNotSetUp(db: Db, employee: EmployeeRecord, today: IsoDate): boolean {
  if (employee.info.balanceFrom != null) return false
  const first = db.select({ first: min(entries.date) }).from(entries).innerJoin(employees, eq(entries.employeeId, employees.id))
    .where(eq(employees.facilityId, employee.facilityId)).get()?.first ?? null
  return balanceNotSetUp(employee.info, first, today)
}

export function getBalanceOverview(db: Db, facilityId: number, year: number, month: number, today: IsoDate): BalanceDto[] {
  const monthStart = toIsoDate(year, month, 1)
  const monthEnd = toIsoDate(year, month, daysInMonth(year, month))
  const staff = loadEmployees(db, facilityId).filter(employee => isEmployedInRange(employee.info, monthStart, monthEnd))
  return computeBalances(db, facilityId, staff, monthEnd, today)
}
