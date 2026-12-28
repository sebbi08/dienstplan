import {
  creditedWithoutStamping, creditsFullDuration, dayCredit, isAwayCode, isFullCreditTraining, isOnSite, isWorkEntry,
  timeOffMinutes, wholeTimedDayDecides,
} from './balance'
import { isWeekend } from './dates'
import { isPublicHolidayIn, type HolidayRules } from './holidays'
import { isRealDuty } from './longAbsence'
import type { MaternityWarning } from './maternity'
import { ALL_WEEKDAYS, careUntilOn, hoursOn, isEntered, ruleAppliesOn, type OpeningHours } from './openingHours'
import { dailyTarget, isWorkday, type EmploymentInfo } from './targets'
import { dayBreakRuleViolated, type BreakMode } from './stamping'
import type { RecordSpan } from './timeRecords'
import type { CodeKey, DomainEntry, IsoDate, Minutes } from './types'
import type { YouthWarning } from './youthProtection'

/**
 * How a Pflichtdienst counts: `exact` = „Genau dieser Dienst“, the duties with exactly this start (and end, if set);
 * `span` = „Zeitraum besetzt“, the staff in the house at every moment of [start, end), whatever their duty (end required).
 */
export const COVERAGE_MODES = ['exact', 'span'] as const
export type CoverageMode = typeof COVERAGE_MODES[number]

export interface CoverageRule {
  id: number
  label: string
  start: Minutes
  end: Minutes | null
  minCount: number
  /** Missing = 'exact'. */
  mode?: CoverageMode
  /** The group the rule applies to (null or missing = the whole facility). */
  groupId?: number | null
  /** That group's name, for the warning. */
  groupName?: string
  /** Weekdays the rule is checked on (mask Mo = 1 … Fr = 16); missing = all weekdays. */
  weekdays?: number
}

export type Warning =
  | { type: 'missing_entry'; date: IsoDate; employeeId: number }
  /**
   * groupName only for a group rule (warnings of facility rules have no such key). `gap` only for a „Zeitraum besetzt“
   * rule: the first maximal interval of its span in which only `found` (the minimum over the span) are there.
   */
  | {
    type: 'coverage'; date: IsoDate; ruleId: number; label: string; found: number; required: number; groupName?: string
    gap?: { start: Minutes; end: Minutes }
  }
  /**
   * Too few staff at opening / until closing; groupName and groupId only for a group with its own hours. `careEnd`: the
   * closing side was counted at the „Betreuung nur bis“ time instead of the Schließung (same variant for hiding and
   * „Zur Kenntnis genommen“; the text says „Betreuungsende“).
   */
  | {
    type: 'edge'; date: IsoDate; edge: 'opening' | 'closing'; time: Minutes; found: number; required: number; groupName?: string
    groupId?: number; careEnd?: true
  }
  | { type: 'target_gap'; date: IsoDate; employeeId: number; missingMinutes: number }
  | { type: 'open_record'; date: IsoDate; employeeId: number }
  | { type: 'missing_record'; date: IsoDate; employeeId: number }
  | { type: 'break_rule'; date: IsoDate; employeeId: number }
  | { type: 'record_without_plan'; date: IsoDate; employeeId: number }
  /** Stamped on a day whose plan is a full-day absence (Urlaub, Schließtag): the stamped time does not count. */
  | { type: 'record_on_absence'; date: IsoDate; employeeId: number }
  /** More than 10 hours of planned work on the day (§ 3 ArbZG, workingTimeLaw.ts); `minutes` worked. */
  | { type: 'max_hours'; date: IsoDate; employeeId: number; minutes: number }
  /** The same from the stamped (credited) time of a day of the time tracking. */
  | { type: 'max_hours_recorded'; date: IsoDate; employeeId: number; minutes: number }
  /** Less than 11 hours of rest from `from` on the day before to `to` on this day (§ 5 ArbZG), as planned. */
  | { type: 'short_rest'; date: IsoDate; employeeId: number; from: Minutes; to: Minutes }
  /** The same from the stamped times. */
  | { type: 'short_rest_recorded'; date: IsoDate; employeeId: number; from: Minutes; to: Minutes }
  /** More than 6 hours of planned work in a row without a break of at least 15 minutes (§ 4 Satz 3 ArbZG); not for under-18s. */
  | { type: 'long_stretch'; date: IsoDate; employeeId: number; minutes: number }
  /** More „Kind krank“ days than the entitlement of the year (§ 45 SGB V, employeeChildren.ts), `taken` counted to `date`;
   * both null for a viewer without the personal data (they tell the children and „alleinerziehend“). */
  | { type: 'child_sick_days'; date: IsoDate; employeeId: number; taken: number | null; entitlement: number | null }
  /** A working time rule of a Mutterschutz case broken (§§ 4–6 MuSchG, maternity.ts); only for viewers of the case. */
  | MaternityWarning
  /**
   * The same for a plan viewer who may not see the case: „Arbeitszeitgrenze überschritten“, one per person and day,
   * telling neither the rule nor the reason; `minutes` are the day's planned working minutes (a change shows it again).
   */
  | { type: 'work_limit'; date: IsoDate; employeeId: number; minutes: number }
  /** A rule of the Jugendarbeitsschutz broken by the plan (JArbSchG, youthProtection.ts) on a day the person is under 18. */
  | YouthWarning
  /**
   * „Geburtsjahr fehlt – Jugendarbeitsschutz kann nicht geprüft werden“: once a month (the person's first employed day of
   * it) for a trainee, student, intern or „keine pädagogische Kraft“ without a birth year; only for employees.personal.
   */
  | { type: 'youth_birth_year'; date: IsoDate; employeeId: number }
  /**
   * „Geburtstag fehlt – Jugendarbeitsschutz kann nicht sicher geprüft werden“: a birth year without a birthday in the year
   * of the 18th birthday, once a month (the first such employed day of it); only for employees.personal.
   */
  | { type: 'youth_birthday'; date: IsoDate; employeeId: number }
  /**
   * Too few staff in a group by the state's presence rule (Personalschlüssel) during [from, to); consecutive slots
   * with the same gap are merged. `fachkraft` = too few Fachkräfte, else too few staff in total.
   */
  | {
    type: 'staffing'; date: IsoDate; groupId: number; groupName: string; from: Minutes; to: Minutes
    have: number; need: number; fachkraft: boolean
  }
  /**
   * „Dienst während längerer Abwesenheit“: work is still planned on a day of an entered long absence (Langzeitkrank,
   * Kur/Reha, Sonstiges, shared/domain/longAbsence.ts); it does not count for the coverage. Tells no reason.
   */
  | { type: 'long_absence_duty'; date: IsoDate; employeeId: number }
  /**
   * „Fortbildung nicht eingetragen“: a Pflichttermin with „im Dienstplan eintragen“ (server/services/eventTraining.ts)
   * could not put its Fortbildung into the person's day, because an entry of the day lies in its time (`start`–`end`,
   * the appointment's). Never its title: the plan's editors may be outside the appointment's audience. Gone once the day
   * has a Fortbildung or nothing in its time any more.
   */
  | { type: 'training_conflict'; date: IsoDate; employeeId: number; start: Minutes; end: Minutes }

/**
 * A long absence on the day (shared/domain/longAbsence.ts): `stored` = an entered one (Langzeitkrank, Kur/Reha,
 * Sonstiges) – the person is not expected and planned duties do not count for the coverage; `derived` = Mutterschutz
 * booked in the plan or a full Elternzeit – not expected, but a duty planned anyway (e.g. work chosen before the birth)
 * counts as before.
 */
export type LongAbsenceDay = 'stored' | 'derived'

export interface EmployeeDay {
  employeeId: number
  /** The home group in this facility (null = Springer, a helper of another facility, or no groups). */
  groupId: number | null
  info: EmploymentInfo
  entries: DomainEntry[]
  /** A helper of another facility: their entries count for coverage only (no missing entry, no target gap). */
  coverageOnly?: boolean
  /** The day belongs to another facility's plan (helping out there): it counts as filled; its entries are not passed. */
  busyElsewhere?: boolean
  /** A long absence on the day: no „Eintrag fehlt“, no gap; see LongAbsenceDay. */
  longAbsence?: LongAbsenceDay
  /**
   * A closure day of the facility that does not free the person („Urlaub nur an Schließtagen“ with a closure in
   * „Schließtag“ mode, closureAppliesTo): their own checks (Eintrag fehlt, Sollzeit nicht erreicht) still run there.
   */
  worksOnClosure?: boolean
}

/** Smaller remaining times (e.g. VZ + F2 = 7:45 h of 7:48 h) are not worth a hint; the balance still counts them. */
export const TARGET_GAP_TOLERANCE_MINUTES = 15

export const TARGET_GAP_CODES: CodeKey[] = ['prep_time', 'office']

/** VZ / Büro: timed codes that may lie inside a shift and are filled up to the daily target by hand. */
export function isTargetGapCode(codeKey: CodeKey | null): boolean {
  return codeKey !== null && TARGET_GAP_CODES.includes(codeKey)
}

/**
 * A day the plan is checked: no weekend, no public holiday of the plan's facility (its rules), no closure. A paid free
 * 24 or 31 December (TVöD § 6 Abs. 3) is still checked: staff are freed only as far as the service allows, the Kita may
 * be open.
 */
export function isCheckedDay(date: IsoDate, isClosureDay: boolean, rules: HolidayRules): boolean {
  return !isWeekend(date) && !isPublicHolidayIn(date, rules) && !isClosureDay
}

/** A duty that counts as staff for coverage: a shift or special shift in the house (codes, breaks, home office never do). */
function isDuty(entry: DomainEntry): boolean {
  return (entry.kind === 'shift' || entry.kind === 'special') && isOnSite(entry)
}

function matchesRule(entry: DomainEntry, rule: CoverageRule): boolean {
  return isDuty(entry)
    && entry.start === rule.start
    && (rule.end === null || entry.end === rule.end)
}

/**
 * „Zeitraum besetzt“: per minute of [start, end) the people in the house – a duty counting as staff (shift or special
 * shift, on site, countsAsStaff; for a group rule of its effective group), never in a break (of the entry or a break
 * entry) or a timed code (VZ, Büro, Arzt, Überstundenfrei …) of the same person; a person counts once at a moment.
 * found = the minimum over the span, gap = the first maximal interval with that minimum.
 */
function spanCoverage(
  start: Minutes, end: Minutes, allEntries: CoverageDuty[], groupId: number | null,
): { found: number; gap: { start: Minutes; end: Minutes } } {
  const byPerson = new Map<number, CoverageDuty[]>()
  for (const item of allEntries) {
    const list = byPerson.get(item.entry.employeeId)
    if (list) list.push(item)
    else byPerson.set(item.entry.employeeId, [item])
  }
  const counts = new Array<number>(end - start).fill(0)
  for (const items of byPerson.values()) {
    const there = new Uint8Array(end - start)
    const mark = (from: Minutes, to: Minutes, value: 0 | 1) => {
      if (to > start && from < end) there.fill(value, Math.max(from, start) - start, Math.min(to, end) - start)
    }
    for (const { entry, groupId: group } of items) {
      if (isDuty(entry) && entry.countsAsStaff && (groupId === null || group === groupId) && entry.start !== null && entry.end !== null) {
        mark(entry.start, entry.end, 1)
      }
    }
    // Breaks, and timed codes (Fortbildung with times too) of the person, whatever their group.
    for (const { entry } of items) {
      const blank = entry.kind === 'break' || entry.kind === 'code'
      if (blank && entry.start !== null && entry.end !== null) mark(entry.start, entry.end, 0)
      if (entry.breakStart !== null && entry.breakEnd !== null) mark(entry.breakStart, entry.breakEnd, 0)
    }
    there.forEach((value, index) => { counts[index]! += value })
  }
  const found = Math.min(...counts)
  const first = counts.indexOf(found)
  let last = first
  while (last < counts.length && counts[last] === found) last++
  return { found, gap: { start: start + first, end: start + last } }
}

/** The opening hours of a plan's facility and of those of its groups that have their own. */
export interface DayHoursContext {
  facility: OpeningHours | null
  groups: { groupId: number; groupName: string; hours: OpeningHours }[]
}

const NO_HOURS: DayHoursContext = { facility: null, groups: [] }

/**
 * Edge warnings of one entered opening day: staff at opening (start <= open < end) and until closing (start < close <=
 * end). Where „Betreuung nur bis“ applies on the date (careUntilOn) the closing side counts at the care end instead.
 */
function edgeWarnings(
  date: IsoDate, hours: OpeningHours, duties: { entry: DomainEntry; groupId: number | null }[], group?: { groupId: number; groupName: string },
): Warning[] {
  const day = hoursOn(hours, date)
  if (!isEntered(day)) return []
  const spans = duties
    .filter(({ entry }) => isDuty(entry) && entry.countsAsStaff && entry.start !== null && entry.end !== null)
    .map(({ entry }) => ({ start: entry.start!, end: entry.end! }))
  const warnings: Warning[] = []
  const atOpening = spans.filter(span => span.start <= day.open && span.end > day.open).length
  if (atOpening < hours.minAtOpening) {
    warnings.push({
      type: 'edge', date, edge: 'opening', time: day.open, found: atOpening, required: hours.minAtOpening,
      ...(group === undefined ? {} : { groupName: group.groupName, groupId: group.groupId }),
    })
  }
  const careEnd = careUntilOn(hours, date)
  const until = careEnd ?? day.close
  const atClosing = spans.filter(span => span.start < until && span.end >= until).length
  if (atClosing < hours.minAtClosing) {
    warnings.push({
      type: 'edge', date, edge: 'closing', time: until, found: atClosing, required: hours.minAtClosing,
      ...(group === undefined ? {} : { groupName: group.groupName, groupId: group.groupId }),
      ...(careEnd === null ? {} : { careEnd: true as const }),
    })
  }
  return warnings
}

/** A duty of a day with its effective group: its own group, otherwise the employee's home group (null = none). */
export interface CoverageDuty {
  entry: DomainEntry
  groupId: number | null
}

/**
 * The coverage warnings of one day: the Pflichtdienste (coverage rules on their weekdays; a closed weekday suppresses
 * them) and the staff at opening / until closing of the entered opening hours (the facility's and each group's own).
 * No holiday or closure logic: the plan calls it from dayWarnings on its checked days, the week template editor for
 * each weekday of a template (templateCoverageWarnings), so both count exactly alike.
 */
export function coverageWarnings(
  date: IsoDate, allEntries: CoverageDuty[], rules: CoverageRule[], hours: DayHoursContext = NO_HOURS,
): Warning[] {
  const warnings: Warning[] = []
  const facilityDay = hoursOn(hours.facility, date)
  for (const rule of rules) {
    if (!ruleAppliesOn(rule.weekdays ?? ALL_WEEKDAYS, date)) continue
    // A facility rule counts every duty; a group rule only those whose effective group it is.
    const groupId = rule.groupId ?? null
    // A closed weekday (the group's own day if it set one, else the facility's) is not checked.
    const ruleHours = groupId === null ? undefined : hours.groups.find(group => group.groupId === groupId)?.hours
    const groupDay = hoursOn(ruleHours ?? null, date)
    const hasOwnDay = groupDay !== null && (groupDay.closed || groupDay.open !== null || groupDay.close !== null)
    if ((hasOwnDay ? groupDay : facilityDay)?.closed) continue
    const base = {
      type: 'coverage' as const, date, ruleId: rule.id, label: rule.label, required: rule.minCount,
      ...(groupId === null ? {} : { groupName: rule.groupName ?? '' }),
    }
    if (rule.mode === 'span') {
      // A span needs its end (the settings refuse a span rule without one): such a rule is not checked.
      if (rule.end === null || rule.end <= rule.start) continue
      const { found, gap } = spanCoverage(rule.start, rule.end, allEntries, groupId)
      if (found < rule.minCount) warnings.push({ ...base, found, gap })
      continue
    }
    const found = allEntries
      .filter(item => matchesRule(item.entry, rule) && (groupId === null || item.groupId === groupId)).length
    if (found < rule.minCount) warnings.push({ ...base, found })
  }

  // Facility: every duty of the plan (helpers included); a group with own hours: only its own duties.
  if (hours.facility !== null) warnings.push(...edgeWarnings(date, hours.facility, allEntries))
  for (const group of hours.groups) {
    warnings.push(...edgeWarnings(date, group.hours, allEntries.filter(item => item.groupId === group.groupId), group))
  }
  return warnings
}

/**
 * Warnings of one day of a facility's plan; `holidays` are the plan facility's rules (a person's own days: their info).
 * `hours` are the opening hours: a closed weekday suppresses the coverage rules, entered ones add the edge warnings.
 * On a closure day only the people the closure does not free (worksOnClosure) are checked, without coverage.
 */
export function dayWarnings(
  date: IsoDate, employees: EmployeeDay[], rules: CoverageRule[], isClosureDay: boolean, holidays: HolidayRules,
  hours: DayHoursContext = NO_HOURS,
): Warning[] {
  if (!isCheckedDay(date, false, holidays)) return []
  if (isClosureDay) return personWarnings(date, employees.filter(employee => employee.worksOnClosure))
  // Effective group of a duty: its own group, otherwise the employee's home group (helpers have none here). Someone in an
  // entered long absence is not there: duties still planned for them do not count.
  const allEntries = employees.filter(employee => employee.longAbsence !== 'stored').flatMap(employee => employee.entries
    .map(entry => ({ entry, groupId: entry.groupId ?? employee.groupId })))
  return [...coverageWarnings(date, allEntries, rules, hours), ...personWarnings(date, employees)]
}

/** The checks of each person on a checked day: Eintrag fehlt, Sollzeit nicht erreicht, work in a long absence. */
function personWarnings(date: IsoDate, employees: EmployeeDay[]): Warning[] {
  const warnings: Warning[] = []
  for (const { employeeId, info, entries, coverageOnly, busyElsewhere, longAbsence } of employees) {
    if (coverageOnly || busyElsewhere) continue
    // A long absence: nothing is missing; work still planned in an entered one is named (it does not count).
    if (longAbsence) {
      // Real work (isRealDuty: a duty with times or a whole Büro/VZ day, no Fortbildung).
      if (longAbsence === 'stored' && entries.some(isRealDuty)) {
        warnings.push({ type: 'long_absence_duty', date, employeeId })
      }
      continue
    }
    // Days off of part-time staff (and days outside employment) need no entry.
    if (!isWorkday(info, date)) continue
    if (entries.length === 0) {
      warnings.push({ type: 'missing_entry', date, employeeId })
      continue
    }
    const hasGapCode = entries.some(entry => isTargetGapCode(entry.codeKey) || isAwayCode(entry.codeKey))
    if (!hasGapCode) continue
    const target = dailyTarget(info, date)
    // Hours taken off as "Überstundenfrei" are not missing: the balance pays for them.
    const missing = target - dayCredit(entries, target) - timeOffMinutes(entries)
    if (missing >= TARGET_GAP_TOLERANCE_MINUTES) warnings.push({ type: 'target_gap', date, employeeId, missingMinutes: missing })
  }

  return warnings
}

/**
 * Hints for one past day with time tracking (call only for employed days with start date ≤ date < today).
 * `stampsOffPlan`: stamps away from the plan are fine for this day – „Flexible Arbeitszeit“ of the person, or a day whose
 * Urlaub was given back: no „gestempelt ohne Dienst“ (record_without_plan). A flexible person's stamped free day comes
 * without its free code (workedDayEntries) and is checked like a day without duty; on Krank, Kind krank, Mutterschutz
 * and the other absences „gestempelt trotz Abwesenheit“ stays for everybody.
 */
export function timeWarnings(
  date: IsoDate, employeeId: number, entries: DomainEntry[], records: RecordSpan[], breakMode: BreakMode = 'stamp',
  stampsOffPlan = false,
): Warning[] {
  // A full-credit Fortbildung („volle Dauer anrechnen“) is no absence: the stamps of the day count beside it.
  if (entries.some(entry => entry.creditMode === 'daily_target') && !creditsFullDuration(entries)) {
    return records.length > 0 ? [{ type: 'record_on_absence', date, employeeId }] : []
  }
  // A whole Büro or home-office day counts its target: it needs no stamp, and a stamp on it is no stamp on an absence
  // (not a timed Schließtag beside a full-credit Fortbildung: wholeTimedDayDecides).
  if (wholeTimedDayDecides(entries)) return []
  const warnings: Warning[] = []
  if (records.some(record => record.end === null)) warnings.push({ type: 'open_record', date, employeeId })
  // Home-office entries count without stamping: only other planned work needs records.
  const plannedWork = entries.some(entry => isWorkEntry(entry) && !creditedWithoutStamping(entry))
  if (records.length === 0 && plannedWork) warnings.push({ type: 'missing_record', date, employeeId })
  if (records.length > 0 && entries.length === 0 && !stampsOffPlan) warnings.push({ type: 'record_without_plan', date, employeeId })
  // With automatic breaks the break is deducted anyway, so there is nothing to clock. Home office counts as working time.
  // The breaks of a Fortbildung are not the employer's to show (as for the planned ArbZG hints): only the stamped work counts.
  if (breakMode === 'stamp' && dayBreakRuleViolated(records, entries.filter(entry => !isFullCreditTraining(entry)))) {
    warnings.push({ type: 'break_rule', date, employeeId })
  }
  return warnings
}
