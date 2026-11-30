import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne } from 'drizzle-orm'
import {
  closureLeaveDates, closureOnlyEntitlementDays, closureOnlyIn, closureOnlyLeave, closuresEnteredIn, contractLeaveInYear,
  tvoedLeaveInYear, unpaidCalendarMonths, type ClosureOnlyContractSource, type ClosureOnlyLeave,
} from '../../shared/domain/closureOnlyLeave'
import { countLeaveDays, groupLeaveRanges, leaveAccount, type LeaveDayRule, type LeaveEntitlement } from '../../shared/domain/leave'
import { forfeitDateOf } from '../../shared/domain/leaveForfeit'
import { cutEntitlement, leaveCutMonths, leaveProtection, type LeaveProtection } from '../../shared/domain/parentalLeave'
import { leaveBasisOverYear, statutoryLeaveOverYear } from '../../shared/domain/statutoryLeave'
import { isEmployedInRange, isLeaveWorkday } from '../../shared/domain/targets'
import type { IsoDate } from '../../shared/domain/types'
import type { ClosureLeaveDto, LeaveAccountDto, LeaveEntryKind, LeaveEntryRange } from '../../shared/types/api'
import type { Db } from '../db/client'
import { absenceCodes, closures, employees, entries, facilities } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { entitlementFor, firstEntitlementYear, leaveExtraDaysByYear, leaveExtraDaysOf } from './entitlements'
import { closureColumns, loadClosures, loadEmployee, loadEmployees, loadEntries, type EmployeeRecord } from './queries'

export interface YearEntitlement extends LeaveEntitlement {
  /** The one-off extra days of the year („Zusatztag nur für dieses Jahr“); never carried into a later entitlement. */
  extraDays: number
  /** The year the entitlement (days) was recorded for; earlier than the year when it was carried into it. */
  fromYear: number
  /** True when the carry-over is what was left of the year before (every year after the first recorded one). */
  carriedAutomatically: boolean
  /** Days of the recorded entitlement cut for Elternzeit (§ 17 Abs. 1 BEEG, only when declared); `days` is already cut. */
  parentalLeaveCut: number
}

/**
 * The entitlement of the year after the Elternzeit cut: 1/12 per full calendar month of a full Elternzeit for which the
 * employer declared the cut (§ 17 Abs. 1 BEEG; shared/domain/parentalLeave.ts cutEntitlement rounds what is left).
 */
function cutFor(employee: EmployeeRecord, days: number, year: number): { days: number; cut: number } {
  return cutEntitlement(days, leaveCutMonths(employee.info.parentalLeaves, year))
}

/**
 * Only the employee's own working days count as leave days, and not the days of Langzeitkrank or Kur/Reha (a long
 * absence: sick days, § 9 BUrlG – an Urlaub entry there uses no leave, as if „Krank“ had replaced it).
 */
function leaveDayRule(employee: EmployeeRecord): LeaveDayRule {
  return date => isLeaveWorkday(employee.info, date)
}

/** What counting „Urlaub nur an Schließtagen“ reads once per person (several years in a row read it again otherwise). */
interface ClosureOnlyFacts {
  since: IsoDate | null
  homeClosures: ReturnType<typeof loadClosures>
  /** The former facility's closures when the person moved in from exactly one (see closureOnlyLeaveOf), else null. */
  formerClosures: ReturnType<typeof loadClosures> | null
  tvoed: boolean
}

function closureOnlyFacts(db: Db, employee: EmployeeRecord): ClosureOnlyFacts {
  const since = db.select({ since: employees.facilitySince }).from(employees).where(eq(employees.id, employee.id)).get()?.since ?? null
  const tvoed = db.select({ tvoed: facilities.tvoedSue }).from(facilities).where(eq(facilities.id, employee.facilityId)).get()?.tvoed ?? false
  // The facility the person came from: the one of the closures still linked to entries before the move-in (no move history
  // is stored). Only when that is exactly one facility, else the linked entries alone count (closureOnlyLeaveOf).
  const former = since === null
    ? []
    : [...new Set(db.select({ facilityId: closures.facilityId }).from(entries).innerJoin(closures, eq(entries.closureId, closures.id))
        .where(and(eq(entries.employeeId, employee.id), lt(entries.date, since), ne(closures.facilityId, employee.facilityId))).all()
        .map(row => row.facilityId))]
  return {
    since, tvoed, homeClosures: loadClosures(db, employee.facilityId),
    formerClosures: former.length === 1 ? loadClosures(db, former[0]!) : null,
  }
}

/**
 * „Urlaub nur an Schließtagen“ (shared/domain/closureOnlyLeave.ts): the counted entitlement of the year, or null for a
 * year it does not apply in (closureOnlyIn) and for a year the person is not employed in. Counted are the days the
 * closure booking books as leave (bookClosure): the home facility's closures in „Urlaub“ mode on the person's working
 * days without Langzeitkrank or Kur/Reha (isLeaveWorkday) since moving into the facility; before the move-in the former
 * facility's closures read the same way (when the person came from exactly one facility, else the days of its closures
 * still linked to the person's entries). Weighed like the booking (24/31 December maybe half).
 *
 * The statutory minimum is the BUrlG one over every weekly-hours entry of the year, reduced for unpaid long absences
 * (statutoryLeaveOverYear), without the additional leave of a severe disability (personnel file data, never shown through
 * the account), after a declared Elternzeit cut (§ 17 Abs. 1 BEEG). The contractual entitlement follows the person's
 * „Vertraglicher Urlaubsanspruch“ (contractOf). The year counts as entered only once a closure in „Urlaub“ mode starts in
 * it (closuresEnteredIn). Recomputed live, so a changed closure changes it.
 */
export function closureOnlyLeaveOf(
  db: Db, employee: EmployeeRecord, year: number, facts: ClosureOnlyFacts | null = null,
): ClosureOnlyLeave | null {
  if (!closureOnlyIn(employee, year) || !isEmployedInRange(employee.info, `${year}-01-01`, `${year}-12-31`)) return null
  const { since, homeClosures, formerClosures, tvoed } = facts ?? closureOnlyFacts(db, employee)
  const isLeaveDay = leaveDayRule(employee)
  const home = closureLeaveDates(homeClosures, year, date => (since === null || date >= since) && isLeaveDay(date))
  let before: IsoDate[] = []
  // Entered (closuresEnteredIn): a closure in „Urlaub“ mode starts in the year – at home, or before the move-in in the
  // former facility. One that only runs into the year from the year before (23.12.–08.01.) does not count.
  let enteredBefore = false
  if (since !== null && formerClosures) {
    before = closureLeaveDates(formerClosures, year, date => date < since && isLeaveDay(date))
    enteredBefore = closuresEnteredIn(formerClosures.filter(closure => closure.startDate < since), year)
  }
  else if (since !== null) {
    const linked = db.select({ date: entries.date, startDate: closures.startDate }).from(entries).innerJoin(closures, eq(entries.closureId, closures.id))
      .where(and(
        eq(entries.employeeId, employee.id), eq(closures.mode, 'vacation'), gte(entries.date, `${year}-01-01`),
        lte(entries.date, `${year}-12-31`),
      )).all().filter(row => row.date < since && isLeaveDay(row.date))
    before = linked.map(row => row.date)
    enteredBefore = linked.some(row => row.startDate.startsWith(`${year}-`))
  }
  const dates = [...new Set([...home, ...before])].sort()
  const closuresEntered = closuresEnteredIn(homeClosures, year) || enteredBefore
  const minimum = cutFor(employee, statutoryLeaveOverYear(employee.info, year, false).inYear, year).days
  const contract = contractOf(db, employee, year, tvoed)
  return closureOnlyLeave({
    closureDays: countLeaveDays(dates, employee.halfLeaveOnEves), statutoryMinimum: minimum, closuresEntered,
    contractDays: contract?.days ?? null, contractSource: contract?.source ?? null,
  })
}

/**
 * The contractual entitlement of the year by the person's „Vertraglicher Urlaubsanspruch“ (ClosureOnlyContract), after a
 * declared Elternzeit cut; null when there is none (only the statutory minimum then):
 * - „nach TVöD“: the higher of the TVöD one while the facility works under the TVöD (tvoedLeaveInYear, unpaid leave by
 *   full calendar months) and the entitlement recorded for the year or carried into it (recorded before the switch was set);
 * - „eigener Wert“: the own value, pro rata in a year of joining or leaving (contractLeaveInYear);
 * - „nur gesetzlicher Mindesturlaub“: none; recorded entitlements are not read either.
 */
function contractOf(
  db: Db, employee: EmployeeRecord, year: number, tvoed: boolean,
): { days: number; source: ClosureOnlyContractSource } | null {
  if (employee.closureOnlyContract === 'statutory') return null
  if (employee.closureOnlyContract === 'own') {
    if (employee.closureOnlyContractDays === null) return null
    const days = contractLeaveInYear(employee.closureOnlyContractDays, year, leaveBasisOverYear(employee.info, year), employee.info.leftOn)
    return { days: cutFor(employee, days, year).days, source: 'own' }
  }
  const recorded = entitlementFor(db, employee.id, year)
  // TVöD § 26 Abs. 2 c: 1/12 off per full calendar month of unpaid leave (not the day share the minimum uses).
  const tvoedDays = () => {
    const basis = leaveBasisOverYear(employee.info, year)
    const unpaid = unpaidCalendarMonths(employee.info.longAbsences, year, basis.employedFrom, employee.info.leftOn)
    return tvoedLeaveInYear(year, basis, employee.info.leftOn, unpaid)
  }
  const contracts: { days: number; source: ClosureOnlyContractSource }[] = [
    ...(recorded ? [{ days: cutFor(employee, recorded.days, year).days, source: 'recorded' as const }] : []),
    ...(tvoed ? [{ days: cutFor(employee, tvoedDays(), year).days, source: 'tvoed' as const }] : []),
  ]
  return contracts.reduce<(typeof contracts)[number] | null>((best, next) => (!best || next.days > best.days ? next : best), null)
}

/** One year of the leave chain (leaveChain). */
interface ChainYear {
  entitlement: YearEntitlement | null
  /** „Urlaub nur an Schließtagen“: the counted entitlement of the year (null in any other year). */
  counted: ClosureOnlyLeave | null
  /** What the year carries into the next one (null without an entitlement in it). */
  carriedOut: number | null
}

/**
 * Entitlement and carry-over of an employee in a year, year by year from the first recorded entitlement or the first year
 * of „Urlaub nur an Schließtagen“, whichever comes first:
 *
 * - A year with „Urlaub nur an Schließtagen“ (closureOnlyIn) has the counted days (closureOnlyLeaveOf) and its extra days;
 *   no entitlement in a year without employment. It carries over what is left like any other year – also closure days
 *   not taken because of sickness or Mutterschutz/Beschäftigungsverbot (§ 9 BUrlG, § 24 MuSchG): the forfeiture date and
 *   the notice on remaining leave decide what lapses, as for everyone –, only never a minus. Recorded entitlements are
 *   read only as the contractual entitlement there (contractOf).
 * - Any other year has the days last recorded up to it (none before the first record). The first year of the chain
 *   keeps the carry-over entered for it; every later year carries over what was left of the year before, a minus too.
 *
 * So switching „Urlaub nur an Schließtagen“ on or off from a year on changes nothing in the years before. The one-off
 * extra days of a year („Zusatztag nur für dieses Jahr“) count only in that year: they raise what is available there,
 * so what is left of them carries over like the rest. A declared Elternzeit cut lowers the days of each year it falls in
 * (cutFor).
 */
function leaveChain(db: Db, employee: EmployeeRecord, year: number): ChainYear {
  const first = firstEntitlementYear(db, employee.id)
  const starts = [first, employee.closureOnlyFromYear].filter((start): start is number => start !== null)
  const start = starts.length ? Math.min(...starts) : null
  if (start === null || year < start) return { entitlement: null, counted: null, carriedOut: null }
  const isLeaveDay = leaveDayRule(employee)
  const vacationDates = loadEntries(db, { employeeId: employee.id, from: `${start}-01-01`, to: `${year}-12-31`, codeKey: 'vacation' })
    .map(entry => entry.date)
  const extraDays = leaveExtraDaysByYear(db, employee.id)
  const facts = employee.closureOnlyFromYear !== null && year >= employee.closureOnlyFromYear ? closureOnlyFacts(db, employee) : null
  let carry: number | null = null
  let current: ChainYear = { entitlement: null, counted: null, carriedOut: null }
  for (let at = start; at <= year; at++) {
    const extra = extraDays.get(at) ?? 0
    const ofYear = vacationDates.filter(date => date.startsWith(`${at}-`))
    // "available" does not depend on the day it is looked at, so any date will do.
    const availableOf = (entitlement: LeaveEntitlement) =>
      leaveAccount(entitlement, ofYear, at, `${at}-01-01`, isLeaveDay, employee.halfLeaveOnEves).available
    if (closureOnlyIn(employee, at)) {
      const counted = closureOnlyLeaveOf(db, employee, at, facts)
      if (!counted) {
        // Not employed in the year: nothing carries across it (what was left is paid out on leaving, § 7 Abs. 4 BUrlG).
        current = { entitlement: null, counted: null, carriedOut: null }
        carry = null
        continue
      }
      // The first year of the chain keeps the carry-over entered for it (entitlementFor gives it only for that year).
      const entitlement: YearEntitlement = {
        days: closureOnlyEntitlementDays(counted), carriedOverDays: carry ?? entitlementFor(db, employee.id, at)?.carriedOverDays ?? 0,
        extraDays: extra, fromYear: at,
        carriedAutomatically: carry !== null, parentalLeaveCut: 0,
      }
      const carriedOut = Math.max(0, Math.round(availableOf(entitlement) * 100) / 100)
      current = { entitlement, counted, carriedOut }
      carry = carriedOut
      continue
    }
    const recorded = entitlementFor(db, employee.id, at)
    if (!recorded) {
      // No entitlement in this year: the next recorded year starts the chain anew with its own carry-over.
      current = { entitlement: null, counted: null, carriedOut: null }
      carry = null
      continue
    }
    const cut = cutFor(employee, recorded.days, at)
    const entitlement: YearEntitlement = {
      days: cut.days, parentalLeaveCut: cut.cut, extraDays: extra, carriedOverDays: carry ?? recorded.carriedOverDays,
      fromYear: recorded.fromYear, carriedAutomatically: carry !== null,
    }
    // A year without any employment (before the first or after the last day) carries nothing into the next one: a rehire
    // starts with the carry-over entered for it, not with what was left before (§ 7 Abs. 4 BUrlG: paid out on leaving).
    const employed = isEmployedInRange(employee.info, `${at}-01-01`, `${at}-12-31`)
    current = { entitlement, counted: null, carriedOut: employed ? availableOf(entitlement) : null }
    carry = current.carriedOut
  }
  return current
}

/** Entitlement and carry-over of an employee in a year (leaveChain); null without an entitlement. */
export function yearEntitlement(db: Db, employee: EmployeeRecord, year: number): YearEntitlement | null {
  return leaveChain(db, employee, year).entitlement
}

/**
 * What the year carries into the next one: what is left of it (with „Urlaub nur an Schließtagen“ never a minus); null
 * without an entitlement in the year.
 */
export function leaveCarriedOut(db: Db, employee: EmployeeRecord, year: number): number | null {
  return leaveChain(db, employee, year).carriedOut
}

/**
 * The leave account of one employee (whatever facility they belong to; callers check access). The reasons of
 * Sonderurlaub only with `withReasons`: for Leitung and Träger (employees.sickness) and the employee themselves.
 */
export function getLeaveAccount(db: Db, employeeId: number, year: number, today: IsoDate, withReasons = false): LeaveAccountDto {
  const employee = loadEmployee(db, employeeId)
  if (!employee) throw new ServiceError(404, 'employee_not_found')
  const isLeaveDay = leaveDayRule(employee)
  const vacationDates = loadEntries(db, { employeeId, from: `${year}-01-01`, to: `${year}-12-31`, codeKey: 'vacation' })
    .map(entry => entry.date)
  // Counted once: the chain holds the counted entitlement of the year as well.
  const { entitlement, counted } = leaveChain(db, employee, year)
  return {
    employeeId, name: employee.name, year,
    account: leaveAccount(entitlement, vacationDates, year, today, isLeaveDay, employee.halfLeaveOnEves),
    inheritedFrom: entitlement && entitlement.fromYear !== year ? entitlement.fromYear : null,
    hasEntitlement: entitlement !== null,
    carriedAutomatically: entitlement?.carriedAutomatically ?? false,
    ranges: groupLeaveRanges(vacationDates, isLeaveDay, employee.halfLeaveOnEves),
    entryRanges: entryRanges(db, employee, year, withReasons),
    closures: closureLeave(db, employee, year),
    // Without an entitlement the account counts no extra days, so none are listed either.
    extraDays: entitlement ? leaveExtraDaysOf(db, employeeId, year).map(({ days, reason }) => ({ days, reason })) : [],
    parentalLeaveCut: entitlement?.parentalLeaveCut ?? 0,
    parentalLeaveProtectedUntil: entitlement ? protectedUntil(db, employee, year) : null,
    closureOnly: counted,
  }
}

/** One person with „Urlaub nur an Schließtagen“ and one year about to get Urlaub, with the leave free before. */
export interface ClosureOnlyCheck {
  employee: EmployeeRecord
  year: number
  before: number
}

/**
 * Before Urlaub is written outside a closure booking: the people among the cells with „Urlaub nur an Schließtagen“ in a
 * year touched, per such year, with the leave free then (leaveAvailable; years without an entitlement are left out:
 * nothing counts there).
 */
export function closureOnlyChecks(db: Db, cells: readonly { employeeId: number; date: IsoDate }[]): ClosureOnlyCheck[] {
  const checks: ClosureOnlyCheck[] = []
  const ids = [...new Set(cells.map(cell => cell.employeeId))]
  const flagged = new Set(ids.length === 0
    ? []
    : db.select({ id: employees.id }).from(employees).where(and(inArray(employees.id, ids), isNotNull(employees.closureOnlyFromYear))).all()
        .map(row => row.id))
  for (const [employeeId, own] of Map.groupBy(cells, cell => cell.employeeId)) {
    const employee = flagged.has(employeeId) ? loadEmployee(db, employeeId) : undefined
    if (!employee) continue
    for (const year of new Set(own.map(cell => Number(cell.date.slice(0, 4))))) {
      if (!closureOnlyIn(employee, year)) continue
      const before = leaveAvailable(db, employee, year)
      if (before !== null) checks.push({ employee, year, before })
    }
  }
  return checks
}

/**
 * „Urlaub nur an Schließtagen“: no Urlaub beyond the counted entitlement (closure days, the shortfall up to the minimum
 * or the contract, the extra and the carried-over days): after writing, a year whose free leave went below 0 – and below
 * what it was before, so a year already in the minus after a changed closure can still be edited without adding leave –
 * is refused with 400 closure_only_leave (details: the person's name, the year and the days that were still free).
 * Called inside the writing transaction, so the refusal undoes the write. Sonderurlaub and Überstundenfrei never come here.
 */
export function assertClosureOnlyLeave(db: Db, checks: readonly ClosureOnlyCheck[]): void {
  for (const { employee, year, before } of checks) {
    const after = leaveAvailable(db, employee, year)
    if (after !== null && after < 0 && after < before) {
      throw new ServiceError(400, 'closure_only_leave', { name: employee.name, year, left: Math.max(0, before) })
    }
  }
}

/**
 * The leave of the year still free (leaveAccount's available: entitlement, extra days and carry-over minus the leave of
 * the year, taken or planned; it does not depend on the day it is looked at); null without an entitlement.
 */
export function leaveAvailable(db: Db, employee: EmployeeRecord, year: number): number | null {
  const entitlement = yearEntitlement(db, employee, year)
  if (!entitlement) return null
  const vacationDates = loadEntries(db, { employeeId: employee.id, from: `${year}-01-01`, to: `${year}-12-31`, codeKey: 'vacation' })
    .map(entry => entry.date)
  return leaveAccount(entitlement, vacationDates, year, `${year}-01-01`, leaveDayRule(employee), employee.halfLeaveOnEves).available
}

/**
 * The last day the remaining leave of the year can be taken when an Elternzeit keeps it from lapsing on the facility's
 * forfeiture day (§ 17 Abs. 2 BEEG; null = it lapses as usual). The notice on remaining leave uses it as that year's
 * forfeiture day (leaveForfeit.ts).
 */
export function protectedUntil(db: Db, employee: EmployeeRecord, year: number): IsoDate | null {
  return leaveProtectionOf(db, employee, year)?.until ?? null
}

/** The protection of the year's remaining leave by an Elternzeit with its return day (null = none; see protectedUntil). */
export function leaveProtectionOf(db: Db, employee: EmployeeRecord, year: number): LeaveProtection | null {
  if (!(employee.info.parentalLeaves ?? []).length) return null
  const setting = db.select({ day: facilities.leaveForfeitDay, month: facilities.leaveForfeitMonth }).from(facilities)
    .where(eq(facilities.id, employee.facilityId)).get()
  return setting ? leaveProtection(employee.info.parentalLeaves, year, forfeitDateOf(year, setting)) : null
}

const LEAVE_ENTRY_KINDS: LeaveEntryKind[] = ['vacation', 'special_leave', 'overtime_off']

/**
 * The person's own Urlaub, Sonderurlaub and Überstundenfrei entries of the year as periods of working days (a period
 * bridges days off, see groupLeaveRanges), by start date. The leave a closure booked is left out: it belongs to the
 * closure (closureLeave) and is not removed period by period. Only Urlaub counts 24/31 December as half a day.
 * Sonderurlaub with `withReasons` is split by its reason (key and text), each period with it.
 */
function entryRanges(db: Db, employee: EmployeeRecord, year: number, withReasons: boolean): LeaveEntryRange[] {
  const rows = db.select({
    date: entries.date, key: absenceCodes.key, reason: entries.specialLeaveReason, text: entries.specialLeaveText,
  })
    .from(entries).innerJoin(absenceCodes, eq(entries.absenceCodeId, absenceCodes.id))
    .where(and(
      eq(entries.employeeId, employee.id), isNull(entries.closureId), inArray(absenceCodes.key, LEAVE_ENTRY_KINDS),
      gte(entries.date, `${year}-01-01`), lte(entries.date, `${year}-12-31`),
    )).all()
  const isLeaveDay = leaveDayRule(employee)
  type Group = { kind: LeaveEntryKind; rows: typeof rows; reason: LeaveEntryRange['reason'] }
  const groups = LEAVE_ENTRY_KINDS.flatMap((kind): Group[] => {
    const ofKind = rows.filter(row => row.key === kind)
    if (kind !== 'special_leave' || !withReasons) return [{ kind, rows: ofKind, reason: undefined }]
    const byReason = new Map<string, { key: string | null; text: string | null }>()
    for (const row of ofKind) byReason.set(JSON.stringify([row.reason, row.text]), { key: row.reason, text: row.text })
    return [...byReason].map(([signature, reason]) => ({
      kind, rows: ofKind.filter(row => JSON.stringify([row.reason, row.text]) === signature), reason,
    }))
  })
  return groups
    .flatMap(({ kind, rows: ofGroup, reason }): LeaveEntryRange[] => groupLeaveRanges(
      ofGroup.map(row => row.date), isLeaveDay, kind === 'vacation' && employee.halfLeaveOnEves,
    ).map(range => ({ kind, ...range, ...(reason ? { reason } : {}) })))
    .sort((a, b) => a.from.localeCompare(b.from))
}

/**
 * What each closure (as leave) took from the employee's leave in the year: the home facility's ones touching the year
 * while the person is employed, also with nothing taken, and any other one still linked to the person's entries (a
 * former facility). Counted are the
 * entries still linked to the closure, so a day changed in the plan no longer counts.
 */
function closureLeave(db: Db, employee: EmployeeRecord, year: number): ClosureLeaveDto[] {
  const from = `${year}-01-01`
  const to = `${year}-12-31`
  const linked = db.select({ closureId: entries.closureId, date: entries.date, codeKey: absenceCodes.key })
    .from(entries).innerJoin(absenceCodes, eq(entries.absenceCodeId, absenceCodes.id))
    .where(and(eq(entries.employeeId, employee.id), isNotNull(entries.closureId), gte(entries.date, from), lte(entries.date, to)))
    .all()
  const ids = new Set([
    ...loadClosures(db, employee.facilityId)
      .filter(closure => closure.startDate <= to && closure.endDate >= from && isEmployedInRange(employee.info, closure.startDate, closure.endDate))
      .map(closure => closure.id),
    ...linked.map(row => row.closureId!),
  ])
  if (!ids.size) return []
  const isLeaveDay = leaveDayRule(employee)
  return db.select(closureColumns).from(closures)
    .where(and(inArray(closures.id, [...ids]), eq(closures.mode, 'vacation'))).orderBy(asc(closures.startDate)).all()
    .map((closure) => {
      const own = linked.filter(row => row.closureId === closure.id)
      const dates = (key: string) => [...new Set(own.filter(row => row.codeKey === key).map(row => row.date))].filter(isLeaveDay)
      return {
        closureId: closure.id, label: closure.label, startDate: closure.startDate, endDate: closure.endDate,
        days: countLeaveDays(dates('vacation'), employee.halfLeaveOnEves), closureDays: dates('closure_day').length,
      }
    })
}

/** Leave accounts of the facility's staff employed in the year; the Sonderurlaub reasons only `withReasons`. */
export function getLeaveOverview(db: Db, facilityId: number, year: number, today: IsoDate, withReasons = false): LeaveAccountDto[] {
  return loadEmployees(db, facilityId)
    .filter(employee => isEmployedInRange(employee.info, `${year}-01-01`, `${year}-12-31`))
    .map(employee => getLeaveAccount(db, employee.id, year, today, withReasons))
}
