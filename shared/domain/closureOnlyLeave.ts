import { dateRange } from './dates'
import type { IsoDate } from './types'

/**
 * „Urlaub nur an Schließtagen“ (per employee from a year on: employees.closure_only_from_year, maybe up to
 * closure_only_until_year): in those years the person is free only on the facility's closure days in „Urlaub“ mode and
 * works on every other day – also on the days of a closure in another mode („Schließtag“, e.g. a Konzeptionstag): such a
 * closure books nothing for the person (closureAppliesTo), the day is an ordinary working day. The entitlement of such a
 * year is not entered but counted:
 *
 * - exactly the closure days in „Urlaub“ mode of the year on which the person would work (the booking's rule:
 *   isLeaveWorkday – employed, a contract weekday, no public holiday, no full Elternzeit, no long absence – and only since
 *   moving into the facility), weighed as the booking weighs them (24/31 December maybe half a day);
 * - plus what is missing up to the statutory minimum (BUrlG § 3 over every weekly-hours entry of the year, pro rata § 5,
 *   reduced for unpaid long absences and a declared Elternzeit cut, statutoryLeave.ts): exactly those days may be planned
 *   outside closures (requests and plan), as may the „Zusatztage“ and the carried-over days. No contractual or tariff
 *   entitlement (TVöD, an entitlement recorded for the person) tops it up while the setting is on.
 *
 * As long as no closure in „Urlaub“ mode starts in the year, nothing is topped up (the closures are not known yet: days
 * taken outside them first would later end up as a minus), so only Zusatztage and carried-over days are free. A closure
 * running over the turn of the year (23.12.–08.01.) counts as entered for the year it starts in only (closuresEnteredIn).
 *
 * What is left at the end of the year carries over like everybody's leave (carry-over, forfeiture, the notice on
 * remaining leave, the Elternzeit protection) – also closure days not taken because of sickness (§ 9 BUrlG) or
 * Mutterschutz/Beschäftigungsverbot (§ 24 MuSchG).
 */
export interface ClosureOnlyLeave {
  /** Leave days the year's closures (in „Urlaub“ mode) take on the person's working days. */
  closureDays: number
  /** Whether a closure in „Urlaub“ mode starting in the year is entered (without one nothing is topped up). */
  closuresEntered: boolean
  /** The statutory minimum of the year (BUrlG, pro rata in a year of joining or leaving); without severe disability. */
  statutoryMinimum: number
  /** Days missing up to the statutory minimum (0 while no closure is entered); plannable outside closures. */
  shortfall: number
}

/**
 * The stored „Vertraglicher Urlaubsanspruch“ (employees.closure_only_contract, closure_only_contract_days), set while the
 * entitlement of „Urlaub nur an Schließtagen“ was topped up to a contract. It counts nowhere any more (the entitlement is
 * the closure days, at least the statutory minimum); the stored value is only kept.
 */
export const CLOSURE_ONLY_CONTRACTS = ['tvoed', 'own', 'statutory'] as const
export type ClosureOnlyContract = (typeof CLOSURE_ONLY_CONTRACTS)[number]

/** The setting with its own value (a number only with 'own'). */
export interface ClosureOnlyContractSetting {
  closureOnlyContract: ClosureOnlyContract
  closureOnlyContractDays: number | null
}

/** An own value: 0 to 60 days per year, whole or half days. */
export function isValidContractDays(days: number): boolean {
  return Number.isFinite(days) && days >= 0 && days <= 60 && Number.isInteger(days * 2)
}

/** The years of the switch (EmployeeRecord / the employee detail). */
export interface ClosureOnlyYears {
  closureOnlyFromYear: number | null
  closureOnlyUntilYear: number | null
}

/** Whether „Urlaub nur an Schließtagen“ applies in the year: from its first year on, up to its last one when set. */
export function closureOnlyIn(employee: ClosureOnlyYears, year: number): boolean {
  return employee.closureOnlyFromYear !== null && year >= employee.closureOnlyFromYear
    && (employee.closureOnlyUntilYear === null || year <= employee.closureOnlyUntilYear)
}

/**
 * Whether a closure of the facility in `mode` frees the person on `date` (books Urlaub or „Schließtag“ for them, keeps the
 * day out of requests, week templates and „erster Arbeitstag danach“): always in „Urlaub“ mode; in any other mode not in
 * a year of „Urlaub nur an Schließtagen“ – there such a day is an ordinary working day for the person (target hours,
 * planned as usual, checked by the plan warnings).
 */
export function closureAppliesTo(employee: ClosureOnlyYears, mode: string, date: IsoDate): boolean {
  return mode === 'vacation' || !closureOnlyIn(employee, Number(date.slice(0, 4)))
}

/** The closure covering the date that frees the person (closureAppliesTo), else null. */
export function closureFor<T extends { startDate: IsoDate; endDate: IsoDate; mode: string }>(
  employee: ClosureOnlyYears, closures: readonly T[], date: IsoDate,
): T | null {
  const closure = closures.find(item => item.startDate <= date && date <= item.endDate) ?? null
  return closure && closureAppliesTo(employee, closure.mode, date) ? closure : null
}

/**
 * The years after switching it on (`enabled`) or off from `year` on; the years before stay as they are. Switching on
 * right after its last year (or within it) continues the period; null when that would leave a gap after an earlier period
 * (only one period is stored). Switching off from its first year or earlier removes it altogether.
 */
export function switchClosureOnly(current: ClosureOnlyYears, enabled: boolean, year: number): ClosureOnlyYears | null {
  const { closureOnlyFromYear: from, closureOnlyUntilYear: until } = current
  if (enabled) {
    if (from === null) return { closureOnlyFromYear: year, closureOnlyUntilYear: null }
    if (until === null) return { closureOnlyFromYear: Math.min(from, year), closureOnlyUntilYear: null }
    if (year > until + 1) return null
    return { closureOnlyFromYear: Math.min(from, year), closureOnlyUntilYear: null }
  }
  if (from === null || year <= from) return { closureOnlyFromYear: null, closureOnlyUntilYear: null }
  const last = year - 1
  return { closureOnlyFromYear: from, closureOnlyUntilYear: until === null ? last : Math.min(until, last) }
}

/** Shown with at most two decimals, so it is also computed that way (8,33, not 8,333…). */
const hundredths = (days: number) => Math.round(days * 100) / 100

/** The counted entitlement from the closure days and the statutory minimum of the year. */
export function closureOnlyLeave(input: { closureDays: number; statutoryMinimum: number; closuresEntered?: boolean }): ClosureOnlyLeave {
  const closuresEntered = input.closuresEntered ?? true
  return {
    closureDays: input.closureDays, closuresEntered, statutoryMinimum: input.statutoryMinimum,
    shortfall: closuresEntered ? Math.max(0, hundredths(input.statutoryMinimum - input.closureDays)) : 0,
  }
}

/** The year's entitlement of such a person: the closure days, at least the statutory minimum (once entered). */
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
  const dates = vacationClosuresIn(closures, year)
    .flatMap(closure => dateRange(closure.startDate > `${year}-01-01` ? closure.startDate : `${year}-01-01`, closure.endDate < `${year}-12-31` ? closure.endDate : `${year}-12-31`))
  return [...new Set(dates)].filter(counts).sort()
}

/**
 * Whether the year's closures count as entered: a closure in „Urlaub“ mode starts in the year. One running over the turn
 * of the year (23.12.2026–08.01.2027) does not make the next year entered: its few January days would otherwise unlock the
 * whole top-up of that year before its closures are known.
 */
export function closuresEnteredIn(closures: readonly { startDate: IsoDate; mode: string }[], year: number): boolean {
  return closures.some(closure => closure.mode === 'vacation' && closure.startDate.startsWith(`${year}-`))
}

/** The closures in „Urlaub“ mode touching the year (the same rule as the closure preview's hasClosures). */
export function vacationClosuresIn<T extends { startDate: IsoDate; endDate: IsoDate; mode: string }>(closures: readonly T[], year: number): T[] {
  return closures.filter(closure => closure.mode === 'vacation' && closure.startDate <= `${year}-12-31` && closure.endDate >= `${year}-01-01`)
}
