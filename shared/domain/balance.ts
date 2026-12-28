import { dateRange } from './dates'
import { balanceStart, dailyTarget, isEmployedOn, longSickOn, type EmploymentInfo } from './targets'
import { requiredBreakMinutes } from './timeRecords'
import type { CodeKey, DomainEntry, IsoDate } from './types'

export interface DayResult {
  date: IsoDate
  target: number
  credit: number
  delta: number
}

export interface Totals {
  target: number
  credit: number
  delta: number
}

export interface Adjustment {
  date: IsoDate
  minutes: number
}

export type WorkSpan = Pick<DomainEntry, 'kind' | 'start' | 'end' | 'breakStart' | 'breakEnd'>
  & Partial<Pick<DomainEntry, 'codeKey' | 'creditMode'>>

/** The code "Überstundenfrei": a day (or a time range) off that is taken from the balance. */
export const OVERTIME_OFF = 'overtime_off'

/**
 * Time off taken from the balance: an "Überstundenfrei" entry crediting nothing (its default). With a time range only
 * those minutes are not credited, like a break: working time planned in them does not count either.
 */
export function isTimeOff(entry: Pick<DomainEntry, 'kind'> & Partial<Pick<DomainEntry, 'codeKey' | 'creditMode'>>): boolean {
  return entry.kind === 'code' && entry.codeKey === OVERTIME_OFF && entry.creditMode === 'none'
}

/** Minutes of the time ranges of time-off entries (overlaps once). */
export function timeOffMinutes(entries: WorkSpan[]): number {
  const off = new Uint8Array(24 * 60)
  for (const entry of entries) if (isTimeOff(entry) && entry.start !== null && entry.end !== null) off.fill(1, entry.start, entry.end)
  return off.reduce((sum, minute) => sum + minute, 0)
}

/**
 * Working minutes of one day: overlapping entries (e.g. VZ inside a full shift) count once,
 * break times (breaks of entries and additional breaks) and time off ("Überstundenfrei") never count.
 */
export function workedMinutes(entries: WorkSpan[]): number {
  const worked = new Uint8Array(24 * 60)
  for (const entry of entries) {
    if (entry.kind !== 'break' && !isTimeOff(entry) && entry.start !== null && entry.end !== null) worked.fill(1, entry.start, entry.end)
  }
  for (const entry of entries) {
    const blank = entry.kind === 'break' || isTimeOff(entry)
    if (blank && entry.start !== null && entry.end !== null) worked.fill(0, entry.start, entry.end)
    else if (entry.breakStart !== null && entry.breakEnd !== null) worked.fill(0, entry.breakStart, entry.breakEnd)
  }
  return worked.reduce((sum, minute) => sum + minute, 0)
}

/**
 * A whole working day without times: a timed code (Büro, VZ) entered without start and end („Büro (ganzer Tag)“, as
 * home office „Homeoffice (ganzer Tag)“). It credits the full daily target like a full-day absence, whatever was
 * stamped, needs no stamp and has no time window (so it never counts in coverage or presence windows).
 */
export function isFullDayTimed(entry: Pick<DomainEntry, 'kind' | 'creditMode' | 'start' | 'end'>): boolean {
  return entry.kind === 'code' && entry.creditMode === 'timed' && entry.start === null && entry.end === null
}

/** The day is credited with its daily target: a full-day absence (Urlaub, Krank …) or a full-day timed entry is planned. */
export function creditsDailyTarget(entries: Pick<DomainEntry, 'kind' | 'creditMode' | 'start' | 'end'>[]): boolean {
  return entries.some(entry => entry.creditMode === 'daily_target' || isFullDayTimed(entry))
}

/** The code Fortbildung. */
export const TRAINING = 'training'

type TrainingEntry = Pick<DomainEntry, 'kind' | 'creditMode' | 'start' | 'end'> & Partial<Pick<DomainEntry, 'codeKey' | 'fullCredit'>>

/**
 * „Volle Dauer anrechnen“: a Fortbildung with times whose whole time the hours account credits as working time instead
 * of the daily target – made from a Pflichttermin with „Ganze Dauer als Arbeitszeit anrechnen“
 * (server/services/eventTraining.ts) or ticked by hand. The tick wins whatever the Anrechnung of the code „Fortbildung“
 * (Einstellungen → Codes, „tatsächliche Zeit“ too; decided 2026-12-14). Like Arzt it counts as if stamped
 * (creditedWithoutStamping). Its break is the entered one, but at least the legal one (fullCreditBreakMinutes) – whatever
 * the person's break mode, so a course 9:00–17:00 always credits 7:30. The ArbZG hints do not change: they count a
 * Fortbildung with times as working time anyway.
 */
export function isFullCreditTraining(entry: TrainingEntry): boolean {
  return entry.fullCredit === true && entry.kind === 'code' && entry.codeKey === TRAINING && entry.start !== null && entry.end !== null
}

/** The code Schließtag (a closure day credited like leave, no leave used). */
export const CLOSURE_DAY = 'closure_day'

/**
 * The day credits worked time although a full-credit Fortbildung is planned: no other entry credits the daily target
 * (no Urlaub, Krank, Fortbildung without the mark, whole Büro day …) – except a Schließtag: a course on a Schließtag (a
 * Pflichttermin as Fortbildung, server/services/eventTraining.ts) counts its whole time instead of the Schließtag's daily
 * target, never both – whatever the Anrechnung of the code „Schließtag“ (with „tatsächliche Zeit“ it is a whole timed day
 * without times, isFullDayTimed, and gives way all the same). Anything above the daily target becomes overtime.
 */
export function creditsFullDuration(entries: TrainingEntry[]): boolean {
  return entries.some(isFullCreditTraining) && !entries.some(entry => entry.codeKey !== CLOSURE_DAY
    && ((entry.creditMode === 'daily_target' && !isFullCreditTraining(entry)) || isFullDayTimed(entry)))
}

/**
 * A whole timed day without times (isFullDayTimed: „Büro (ganzer Tag)“, home office as a whole day) decides the day: it
 * counts its target, needs no stamp, and its stamps never deviate. Not a Schließtag with „tatsächliche Zeit“ beside a
 * full-credit Fortbildung (creditsFullDuration): there the course and the stamps count, as on any day. The one test for
 * the time hints, the plan's deviation mark and the time page's „Plan zählt“ / whole-day line.
 */
export function wholeTimedDayDecides(entries: TrainingEntry[]): boolean {
  return entries.some(isFullDayTimed) && !creditsFullDuration(entries)
}

/** The day credits its daily target whatever was worked or stamped: creditsDailyTarget, unless creditsFullDuration. */
export function creditsTargetOnly(entries: TrainingEntry[]): boolean {
  return creditsDailyTarget(entries) && !creditsFullDuration(entries)
}

type TrainingSpan = TrainingEntry & Pick<DomainEntry, 'breakStart' | 'breakEnd'>

/** Minutes of the entered break of an entry (0 without one). */
function enteredBreak(entry: Pick<DomainEntry, 'breakStart' | 'breakEnd'>): number {
  return entry.breakStart !== null && entry.breakEnd !== null ? entry.breakEnd - entry.breakStart : 0
}

/**
 * The break a full-credit Fortbildung deducts, by § 4 ArbZG as the app applies it to time entries (requiredBreakMinutes:
 * 30 minutes over 6 hours, 45 over 9): without an entered break the legal one for its whole time (9:00–17:00 → 30), with
 * one the entered break, but at least the legal one for the time without it. The same in the plan, the forecast and the
 * time tracking, whatever the person's break mode.
 */
export function fullCreditBreakMinutes(entry: Pick<DomainEntry, 'start' | 'end' | 'breakStart' | 'breakEnd'>): number {
  if (entry.start === null || entry.end === null) return 0
  const entered = enteredBreak(entry)
  const gross = entry.end - entry.start
  return entered === 0 ? requiredBreakMinutes(gross) : Math.max(entered, requiredBreakMinutes(gross - entered))
}

/** What a full-credit Fortbildung credits of its time: the time without its break (fullCreditBreakMinutes). */
export function fullCreditMinutes(entry: Pick<DomainEntry, 'start' | 'end' | 'breakStart' | 'breakEnd'>): number {
  if (entry.start === null || entry.end === null) return 0
  return Math.max(0, entry.end - entry.start - fullCreditBreakMinutes(entry))
}

/**
 * The legal break of the day's full-credit Fortbildungen beyond what is entered as their breaks (the entered ones are
 * left out of the worked minutes already): what dayCredit and the stamped time tracking deduct on top.
 */
export function legalTrainingBreak(entries: TrainingSpan[]): number {
  return entries.filter(isFullCreditTraining).reduce((sum, entry) => sum + fullCreditBreakMinutes(entry) - enteredBreak(entry), 0)
}

export function dayCredit(entries: DomainEntry[], target: number): number {
  if (creditsTargetOnly(entries)) return target
  return Math.max(0, workedMinutes(entries) - legalTrainingBreak(entries))
}

/** A timed entry that is working time: a shift, a special shift or a timed code (VZ, Büro); never a break or an absence. */
export function isWorkEntry(entry: Pick<DomainEntry, 'kind' | 'creditMode' | 'start'>): boolean {
  return entry.start !== null && entry.kind !== 'break' && (entry.kind !== 'code' || entry.creditMode === 'timed')
}

/** Codes that are working time but away from the house and never home office: a doctor's appointment. */
export const AWAY_CODES: CodeKey[] = ['doctor']

export function isAwayCode(codeKey: CodeKey | null | undefined): boolean {
  return !!codeKey && AWAY_CODES.includes(codeKey)
}

export function canBeHomeOffice(codeKey: CodeKey | null | undefined): boolean {
  return !isAwayCode(codeKey)
}

/**
 * Whether a planned entry puts its person in the house, there for the children: a home-office entry or an away code
 * (Arzt) never does. The one place deciding it for the coverage rules and opening/closing minimums, the
 * Personalschlüssel presence check and the monthly Ist, the day overview and the group attendance; both still count as
 * working time for the balance.
 */
export function isOnSite(entry: Pick<DomainEntry, 'homeOffice'> & Partial<Pick<DomainEntry, 'codeKey'>>): boolean {
  return entry.homeOffice !== true && !isAwayCode(entry.codeKey)
}

/**
 * Working time that counts as if it had been stamped, because the person is not at the workplace to stamp: home office
 * and away codes (Arzt). With time tracking these days are credited from the plan and need no record.
 */
export function creditedWithoutStamping(
  entry: Pick<DomainEntry, 'kind' | 'creditMode' | 'start' | 'end'> & Partial<Pick<DomainEntry, 'codeKey' | 'homeOffice' | 'fullCredit'>>,
): boolean {
  // A full-credit Fortbildung is working time away from the house too (isFullCreditTraining).
  return ((entry.homeOffice === true || isAwayCode(entry.codeKey)) && isWorkEntry(entry) && entry.end !== null) || isFullCreditTraining(entry)
}

/**
 * The day has planned working time and no full-day absence (an entry crediting the daily target, e.g. Krank or
 * Urlaub): only on such a day someone can fall ill during duty ("Im Dienst erkrankt").
 */
export function hasPlannedDuty(entries: Pick<DomainEntry, 'kind' | 'creditMode' | 'start'>[]): boolean {
  return !entries.some(entry => entry.creditMode === 'daily_target') && entries.some(isWorkEntry)
}

/** The code Urlaub (the leave that uses a leave day). */
export const VACATION = 'vacation'

/**
 * The codes of a free day for „Flexible Arbeitszeit“: Urlaub, Überstundenfrei, Schließtag and Feiertag. Stamped time
 * counts on top of their daily target. Never Krank, Kind krank, Mutterschutz/Beschäftigungsverbot, Sonderurlaub,
 * Fortbildung, Schule or Sonstiges: those stay as they are.
 */
export const FREE_DAY_CODES: readonly CodeKey[] = [VACATION, OVERTIME_OFF, CLOSURE_DAY, 'holiday']

/**
 * The day's entries once its Urlaub is given back („Urlaubstag zurückgeben“): without the Urlaub entries, so the day
 * credits what was stamped and uses no leave. The plan entry itself stays unchanged.
 */
export function withoutVacation<T extends Pick<DomainEntry, 'kind' | 'codeKey'>>(entries: T[]): T[] {
  return entries.filter(entry => !(entry.kind === 'code' && entry.codeKey === VACATION))
}

/**
 * A free day whose daily target stays credited while stamps count on top („Flexible Arbeitszeit“): the day credits its
 * target only (creditsTargetOnly) and every entry deciding that is a free code (FREE_DAY_CODES). Weekends, holidays
 * without an entry and days without duty need no rule: their stamps count anyway (computeDay).
 */
export function stampsCountOnTop(entries: TrainingEntry[]): boolean {
  if (!creditsTargetOnly(entries)) return false
  const deciding = entries.filter(entry => entry.creditMode === 'daily_target' || isFullDayTimed(entry))
  return deciding.length > 0 && deciding.every(isFreeDayEntry)
}

/** An entry making the day free (FREE_DAY_CODES as a full-day code). */
function isFreeDayEntry(entry: TrainingEntry): boolean {
  return entry.kind === 'code' && !!entry.codeKey && FREE_DAY_CODES.includes(entry.codeKey)
    && (entry.creditMode === 'daily_target' || isFullDayTimed(entry))
}

/**
 * The day's entries without those making it free: a flexible person's stamped free day is checked like a day without
 * duty (break rule, working time law), since its stamps count (stampsCountOnTop).
 */
export function withoutFreeDay<T extends TrainingEntry>(entries: T[]): T[] {
  return entries.filter(entry => !isFreeDayEntry(entry))
}

/** A whole home-office day without times decides the day („Homeoffice (ganzer Tag)“). */
export function isWholeHomeOfficeDay(entries: (TrainingEntry & Partial<Pick<DomainEntry, 'homeOffice'>>)[]): boolean {
  return !entries.some(entry => entry.creditMode === 'daily_target')
    && wholeTimedDayDecides(entries) && entries.some(entry => isFullDayTimed(entry) && entry.homeOffice === true)
}

/** Recorded time replaces the plan for days in [from, today) (Zeiterfassung). */
export interface ActualTime {
  /** First day credited from time records ("Zeiterfassung ab"). */
  from: IsoDate
  /** Today: today and later days still use the plan as forecast. */
  today: IsoDate
  /** Recorded minutes (closed records only) per date of one employee. */
  minutesByDate: Map<IsoDate, number>
  /**
   * Days credited from the plan although they lie in the range of the records ("Im Dienst erkrankt": the planned
   * working time counts in full even when less was stamped; when more was stamped, the stamped time counts).
   */
  plannedDates?: Set<IsoDate>
  /**
   * Days whose stamps were deleted after their period: `minutesByDate` holds what they counted (time_day_credits), the
   * times themselves are gone – no hints about missing or late stamps for them.
   */
  creditedDates?: ReadonlySet<IsoDate>
  /**
   * „Flexible Arbeitszeit“ of the person (Leitung, Büro, Homeoffice): on a free day (stampsCountOnTop) the stamped
   * minutes count on top of its daily target, and a whole home-office day with stamps counts the stamps (flexibleExtra).
   */
  flexible?: boolean
  /** Days whose Urlaub was given back („Urlaubstag zurückgeben“): they count without the Urlaub (withoutVacation). */
  returnedLeave?: ReadonlySet<IsoDate>
}

/** The entries the day counts with: without the Urlaub when it was given back (ActualTime.returnedLeave). */
export function countedEntries<T extends Pick<DomainEntry, 'kind' | 'codeKey'>>(entries: T[], date: IsoDate, actual: ActualTime | undefined): T[] {
  return actual?.returnedLeave?.has(date) ? withoutVacation(entries) : entries
}

/**
 * What „Flexible Arbeitszeit“ adds to a free day of the records' range: the stamped minutes on top of its daily target
 * (stampsCountOnTop; 0 for anyone else, outside the range and on any other day). The one value the hours account and
 * the time page's line „zusätzlich gearbeitet“ use. `entries` as counted (countedEntries).
 */
export function flexibleExtra(entries: DomainEntry[], date: IsoDate, actual: ActualTime | undefined): number {
  if (!actual?.flexible || !usesRecords(actual, date) || !stampsCountOnTop(entries)) return 0
  return actual.minutesByDate.get(date) ?? 0
}

/** The day lies in the range of the time records (shown and checked against them). */
export function usesRecords(actual: ActualTime | undefined, date: IsoDate): boolean {
  return actual !== undefined && actual.from <= date && date < actual.today
}

/** The day's credit comes from the time records: a day of their range that is not credited from the plan. */
export function creditsRecords(actual: ActualTime | undefined, date: IsoDate): boolean {
  return usesRecords(actual, date) && !actual!.plannedDates?.has(date)
}

/**
 * „Flexible Arbeitszeit“: a whole home-office day of the records' range with stamped minutes counts the stamps, not its
 * target. Stamped = minutes from closed records (an open record counts nothing, as everywhere); the one rule the hours
 * account and the time page use. `entries` as counted (countedEntries).
 */
export function stampedWholeHomeOffice(entries: DomainEntry[], date: IsoDate, actual: ActualTime | undefined): boolean {
  return actual?.flexible === true && usesRecords(actual, date) && isWholeHomeOfficeDay(entries)
    && (actual.minutesByDate.get(date) ?? 0) > 0
}

export function computeDay(info: EmploymentInfo, date: IsoDate, planEntries: DomainEntry[], actual?: ActualTime): DayResult {
  const target = dailyTarget(info, date)
  // A day whose Urlaub was given back counts without it: what was stamped (the plan entry stays as it is).
  const entries = countedEntries(planEntries, date, actual)
  let credit = 0
  // Langzeitkrank and Kur/Reha (a long absence, shared/domain/longAbsence.ts): credited as a whole day „Krank“, whatever
  // is still planned or stamped, without a plan entry.
  if (isEmployedOn(info, date) && longSickOn(info, date)) credit = target
  else if (isEmployedOn(info, date)) {
    const planned = dayCredit(entries, target)
    // „Flexible Arbeitszeit“: a whole home-office day with stamps counts the stamps, not its target.
    const stampedHomeOffice = stampedWholeHomeOffice(entries, date, actual)
    // A full-day absence or a whole Büro/home-office day counts its target, also on days of the records. A full-credit
    // Fortbildung counts as stamped: its minutes are part of the recorded ones (creditedWithoutStamping). With
    // „Flexible Arbeitszeit“ a free day adds the stamped minutes on top (flexibleExtra).
    if (stampedHomeOffice) credit = actual!.minutesByDate.get(date) ?? 0
    else if (creditsTargetOnly(entries) || !usesRecords(actual, date)) {
      credit = planned + flexibleExtra(entries, date, actual)
    }
    else {
      const recorded = actual!.minutesByDate.get(date) ?? 0
      // "Im Dienst erkrankt": the plan counts in full, but never less than was actually recorded.
      credit = creditsRecords(actual, date) ? recorded : Math.max(planned, recorded)
    }
  }
  return { date, target, credit, delta: credit - target }
}

export function computeRange(
  info: EmploymentInfo, entries: DomainEntry[], from: IsoDate, to: IsoDate, actual?: ActualTime,
): DayResult[] {
  const byDate = new Map<IsoDate, DomainEntry[]>()
  for (const entry of entries) {
    if (entry.date < from || entry.date > to) continue
    const list = byDate.get(entry.date) ?? []
    list.push(entry)
    byDate.set(entry.date, list)
  }
  return dateRange(from, to).map(date => computeDay(info, date, byDate.get(date) ?? [], actual))
}

export function summarize(days: DayResult[]): Totals {
  return days.reduce(
    (totals, day) => ({
      target: totals.target + day.target,
      credit: totals.credit + day.credit,
      delta: totals.delta + day.delta,
    }),
    { target: 0, credit: 0, delta: 0 },
  )
}

/**
 * The hours account at the end of `until`: every adjustment dated until then (also one dated before „Stundenkonto ab“:
 * it is a deliberate manual booking) plus the day deltas from balanceStart on (the first weekly hours, or „Stundenkonto
 * ab“ when later).
 */
export function balanceUntil(
  info: EmploymentInfo, entries: DomainEntry[], adjustments: Adjustment[], until: IsoDate,
  actual?: ActualTime,
): number {
  const adjusted = adjustments.filter(a => a.date <= until).reduce((sum, a) => sum + a.minutes, 0)
  const start = balanceStart(info)
  if (start === null || start > until) return adjusted
  return adjusted + summarize(computeRange(info, entries, start, until, actual)).delta
}
