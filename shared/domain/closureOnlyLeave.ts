import { dateRange } from './dates'
import type { IsoDate } from './types'

/**
 * „Urlaub nur an Schließtagen“ (per employee, employees.closure_only_leave): the person takes leave only during the
 * facility's closures in „Urlaub“ mode. Their entitlement of a year is not entered but counted:
 *
 * - the closure days of the year on which the person would work (the booking's rule: isLeaveWorkday – employed, a
 *   contract weekday, no public holiday, no full Elternzeit, no long absence – and only since moving into the facility),
 *   weighed as the booking weighs them (24/31 December maybe half a day);
 * - plus what is missing up to the statutory minimum (BUrlG § 3, pro rata § 5, statutoryLeave.ts; after a declared
 *   Elternzeit cut): those days may be planned outside closures (requests and plan), as may the „Zusatztage“.
 *
 * Nothing carries over into the next year (Resturlaub 0, no notice on forfeiture): the leave is taken in the closures by
 * construction. Sonderurlaub and Überstundenfrei are not affected.
 */
export interface ClosureOnlyLeave {
  /** Leave days the year's closures (in „Urlaub“ mode) take on the person's working days. */
  closureDays: number
  /** The statutory minimum of the year (BUrlG, pro rata in a year of joining or leaving); without severe disability. */
  statutoryMinimum: number
  /** Days missing up to the statutory minimum (0 when the closures give enough); they may be planned outside closures. */
  shortfall: number
}

/** Shown with at most two decimals, so it is also computed that way (8,33, not 8,333…). */
const hundredths = (days: number) => Math.round(days * 100) / 100

/** The counted entitlement from the closure days and the statutory minimum of the year. */
export function closureOnlyLeave(closureDays: number, statutoryMinimum: number): ClosureOnlyLeave {
  return { closureDays, statutoryMinimum, shortfall: Math.max(0, hundredths(statutoryMinimum - closureDays)) }
}

/** The year's entitlement of such a person: the closure days, at least the statutory minimum. */
export function closureOnlyEntitlementDays(leave: ClosureOnlyLeave): number {
  return hundredths(leave.closureDays + leave.shortfall)
}

/**
 * The days of the year inside closures in „Urlaub“ mode that `counts` accepts (the person's working days), each once,
 * sorted. Closures in „Schließtag“ mode take no leave and are left out.
 */
export function closureLeaveDates(
  closures: readonly { startDate: IsoDate; endDate: IsoDate; mode: string }[], year: number, counts: (date: IsoDate) => boolean,
): IsoDate[] {
  const start = `${year}-01-01`
  const end = `${year}-12-31`
  const dates = closures
    .filter(closure => closure.mode === 'vacation' && closure.startDate <= end && closure.endDate >= start)
    .flatMap(closure => dateRange(closure.startDate > start ? closure.startDate : start, closure.endDate < end ? closure.endDate : end))
  return [...new Set(dates)].filter(counts).sort()
}
