import { dateRange, monthDates } from './dates'
import { fullEmploymentMonths, roundPart, type YearLeaveBasis } from './statutoryLeave'
import { tvoedLeaveDaysPerYear } from './tvoed'
import type { IsoDate } from './types'

/**
 * „Urlaub nur an Schließtagen“ (per employee from a year on: employees.closure_only_from_year, maybe up to
 * closure_only_until_year): in those years the person takes leave during the facility's closures in „Urlaub“ mode. Their
 * entitlement of such a year is not entered but counted:
 *
 * - the closure days of the year on which the person would work (the booking's rule: isLeaveWorkday – employed, a
 *   contract weekday, no public holiday, no full Elternzeit, no long absence – and only since moving into the facility),
 *   weighed as the booking weighs them (24/31 December maybe half a day);
 * - plus what is missing up to the higher of the statutory minimum (BUrlG § 3 over every weekly-hours entry of the year,
 *   pro rata § 5, reduced for unpaid long absences and a declared Elternzeit cut, statutoryLeave.ts) and the contractual
 *   entitlement (per person, „Vertraglicher Urlaubsanspruch“ – ClosureOnlyContract: by the TVöD while the facility works
 *   under it, or the entitlement recorded for the person; an own value; or none, only the statutory minimum): those days
 *   may be planned outside closures (requests and plan), as may the „Zusatztage“ and the carried-over days.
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
  /** The contractual entitlement of the year when known (contractSource), null otherwise. */
  contractDays: number | null
  /**
   * Where contractDays comes from: the TVöD (facility switch) or the entitlement recorded for the person (both with the
   * setting „nach TVöD“), or the person's own value („eigener Wert“).
   */
  contractSource: ClosureOnlyContractSource | null
  /** Days missing up to the higher of minimum and contract (0 while no closure is entered); plannable outside closures. */
  shortfall: number
}

export type ClosureOnlyContractSource = 'tvoed' | 'recorded' | 'own'

/**
 * „Vertraglicher Urlaubsanspruch“ of a person with „Urlaub nur an Schließtagen“ (employees.closure_only_contract):
 * - 'tvoed' (default): by the TVöD while the facility's switch „Wir arbeiten nach TVöD SuE“ is on, or the entitlement
 *   recorded for the person when higher (the behaviour before the setting existed);
 * - 'own': an own value of days per year (closure_only_contract_days), pro rata in a year of joining or leaving;
 * - 'statutory': no tariff, only the statutory minimum (recorded entitlements are not read either).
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

/** The counted entitlement from the closure days, the statutory minimum and the contractual entitlement of the year. */
export function closureOnlyLeave(input: {
  closureDays: number
  statutoryMinimum: number
  closuresEntered?: boolean
  contractDays?: number | null
  contractSource?: ClosureOnlyContractSource | null
}): ClosureOnlyLeave {
  const closuresEntered = input.closuresEntered ?? true
  const contractDays = input.contractDays ?? null
  const leave = {
    closureDays: input.closureDays, closuresEntered, statutoryMinimum: input.statutoryMinimum, contractDays,
    contractSource: contractDays === null ? null : input.contractSource ?? null,
  }
  return { ...leave, shortfall: closuresEntered ? Math.max(0, hundredths(closureOnlyTarget(leave) - input.closureDays)) : 0 }
}

/** The higher of the statutory minimum and the contractual entitlement: what the year has to give at least. */
export function closureOnlyTarget(leave: Pick<ClosureOnlyLeave, 'statutoryMinimum' | 'contractDays'>): number {
  return Math.max(leave.statutoryMinimum, leave.contractDays ?? 0)
}

/** Whether the contractual entitlement (not the statutory minimum) sets the target and asks for more than the closures. */
export function contractShortfall(leave: ClosureOnlyLeave): boolean {
  return leave.shortfall > 0 && leave.contractDays !== null && leave.contractDays > leave.statutoryMinimum
}

/** The year's entitlement of such a person: the closure days, at least the minimum or contractual one (once entered). */
export function closureOnlyEntitlementDays(leave: ClosureOnlyLeave): number {
  return hundredths(leave.closureDays + leave.shortfall)
}

/**
 * The own contractual value („eigener Wert“, days per year on the person's own working days) in the year: whole in a year
 * of full employment; 1/12 per full month when the employment starts or ends during the year; reduced by the share of
 * unpaid leave (as tvoedLeaveInYear); a part rounded as § 5 (2) BUrlG rounds (at least half a day up); 0 when not
 * employed in the year.
 */
export function contractLeaveInYear(days: number, year: number, basis: YearLeaveBasis, employedUntil: IsoDate | null): number {
  const months = employedMonths(year, basis, employedUntil)
  if (months === 0) return 0
  if (months === 12 && basis.unpaidShare === 0) return days
  return hundredths(roundPart(days * months / 12 * (1 - basis.unpaidShare)))
}

/** Full months of employment in the year: 12 for the whole year, 0 when not employed in it. */
function employedMonths(year: number, basis: YearLeaveBasis, employedUntil: IsoDate | null): number {
  if (basis.employedFrom === null) return 0
  const yearStart = `${year}-01-01`
  const yearEnd = `${year}-12-31`
  if (basis.employedFrom > yearEnd || (employedUntil !== null && employedUntil < yearStart)) return 0
  const from = basis.employedFrom > yearStart ? basis.employedFrom : yearStart
  const to = employedUntil !== null && employedUntil < yearEnd ? employedUntil : yearEnd
  return from === yearStart && to === yearEnd ? 12 : fullEmploymentMonths(from, to)
}

/**
 * The TVöD entitlement of the year (§ 26 TVöD: 30, from 2027 on 31 days per 5-day week, converted to the working days of
 * the year – every weekly-hours entry by its months, leaveBasisOverYear –; 1/12 per full month when the employment starts
 * or ends during the year, Abs. 2 b; reduced by 1/12 per full calendar month of unpaid leave, Abs. 2 c – `unpaidMonths`,
 * unpaidCalendarMonths), rounded as the TVöD rounds (at least half a day up, less dropped); 0 when not employed in the year.
 */
export function tvoedLeaveInYear(year: number, basis: YearLeaveBasis, employedUntil: IsoDate | null, unpaidMonths = 0): number {
  const months = Math.max(0, employedMonths(year, basis, employedUntil) - unpaidMonths)
  if (months === 0) return 0
  const exact = Math.round(tvoedLeaveDaysPerYear(year) * basis.workdaysPerWeek / 5 * months / 12 * 1e6) / 1e6
  const whole = Math.floor(exact)
  return exact - whole >= 0.5 ? whole + 1 : whole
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
 * The full calendar months of the year spent entirely in an unpaid long absence („Sonstiges“, reason 'other'; an open
 * end runs on): TVöD § 26 Abs. 2 c cuts 1/12 of the leave for each of them. A month only partly unpaid cuts nothing, nor
 * one outside the employment (`employedFrom`–`employedUntil`: those months count for nothing anyway, tvoedLeaveInYear).
 */
export function unpaidCalendarMonths(
  periods: readonly { start: IsoDate; end: IsoDate | null; reason: string }[] | undefined, year: number,
  employedFrom: IsoDate | null = null, employedUntil: IsoDate | null = null,
): number {
  const unpaid = (periods ?? []).filter(period => period.reason === 'other')
  if (unpaid.length === 0) return 0
  let months = 0
  for (let month = 1; month <= 12; month++) {
    const dates = monthDates(year, month)
    if (employedFrom !== null && dates[0]! < employedFrom) continue
    if (employedUntil !== null && dates.at(-1)! > employedUntil) continue
    if (dates.every(date => unpaid.some(period => period.start <= date && (period.end === null || period.end >= date)))) months++
  }
  return months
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
