import { creditedWithoutStamping, isFullCreditTraining, isTimeOff, legalTrainingBreak, stampsCountOnTop, withoutFreeDay } from './balance'
import { absentWithoutPlanEntry, type EmploymentInfo } from './targets'
import { breakMinutes, recordedMinutes, requiredBreakMinutes, type RecordSpan } from './timeRecords'
import type { DomainEntry, IsoDate } from './types'

/** Where an employee may clock in and out: the shared tablet with PIN always; 'both' also allows the own phone ("Mein Dienstplan"). */
export const STAMP_CHANNELS = ['both', 'tablet'] as const
export type StampChannel = (typeof STAMP_CHANNELS)[number]

/** Whether a stamp from this source is allowed for the employee's setting ('self' = own phone; the tablet is always allowed). */
export function mayStampVia(channel: StampChannel, source: 'self' | 'terminal'): boolean {
  return source === 'terminal' || channel === 'both'
}

/** 'stamp': breaks are clocked out and in; 'auto': the break is deducted in full without clocking it. */
export const BREAK_MODES = ['stamp', 'auto'] as const
export type BreakMode = (typeof BREAK_MODES)[number]

/** Minutes of planned breaks on one day: the breaks of shifts plus additional break entries. */
export function plannedBreakMinutes(entries: Pick<DomainEntry, 'kind' | 'start' | 'end' | 'breakStart' | 'breakEnd'>[]): number {
  return entries.reduce((sum, entry) => {
    if (entry.kind === 'break') return sum + (entry.start !== null && entry.end !== null ? entry.end - entry.start : 0)
    return sum + (entry.breakStart !== null && entry.breakEnd !== null ? entry.breakEnd - entry.breakStart : 0)
  }, 0)
}

/**
 * Worked minutes credited for one day of clocked records. With 'stamp' that is the clocked time (gaps are breaks).
 * With 'auto' the planned break (or, without a planned one, the legal minimum) is deducted in full; breaks that were
 * clocked anyway count towards it, so nothing is deducted twice.
 */
export function creditedMinutes(records: RecordSpan[], mode: BreakMode, plannedBreak: number): number {
  const recorded = recordedMinutes(records)
  if (mode === 'stamp' || recorded === 0) return recorded
  const due = plannedBreak > 0 ? plannedBreak : requiredBreakMinutes(recorded)
  return Math.max(0, recorded - Math.max(0, due - breakMinutes(records)))
}

type DayEntry = Pick<DomainEntry, 'kind' | 'creditMode' | 'start' | 'end' | 'breakStart' | 'breakEnd'>
  & Partial<Pick<DomainEntry, 'codeKey' | 'homeOffice' | 'fullCredit'>>

/** „Homeoffice – zählt ohne Stempeln“ and Arzt: an entry with working time whose time counts as if it had been stamped. */
export function isHomeOffice(entry: DayEntry): boolean {
  return creditedWithoutStamping(entry)
}

/**
 * The entries a day's stamps are credited with. „Flexible Arbeitszeit“: on a day the person stamped (a closed record;
 * an open one counts nothing, as everywhere), the stamps count instead of the home office of the plan („Homeoffice –
 * zählt ohne Stempeln“ is left out); without a closed record the plan's home office counts as for everybody. Arzt and a
 * full-credit Fortbildung stay. Anyone else: the entries unchanged.
 */
export function stampedDayEntries<T extends DayEntry>(entries: T[], records: readonly RecordSpan[], flexible: boolean): T[] {
  if (!flexible || !records.some(record => record.end !== null)) return entries
  return entries.filter(entry => !(entry.homeOffice === true && isHomeOffice(entry)))
}

/**
 * What one day credits from its records (dayCreditedMinutes with stampedDayEntries): the one value the hours account
 * (actualTimeFor), the plan's „Ist“ and the day credits kept when old stamps are deleted (retentionOldRows.ts) use.
 */
export function creditedDayMinutes(records: RecordSpan[], entries: DayEntry[], mode: BreakMode, flexible: boolean): number {
  return dayCreditedMinutes(records, stampedDayEntries(entries, records, flexible), mode)
}

/**
 * Stamps away from the plan are fine on this day (timeWarnings' `stampsOffPlan`: no „gestempelt ohne Dienst“): for a
 * person with „Flexible Arbeitszeit“ and on a day whose Urlaub was given back – but never on a day absent without a plan
 * entry (Langzeitkrank, Kur/Reha, Sonstiges, a full Elternzeit), where stamping stays a hint for everybody. The one
 * rule of the time page and the plan.
 */
export function stampsOffPlanOn(info: EmploymentInfo, date: IsoDate, flexible: boolean, returned: boolean): boolean {
  return (flexible || returned) && !absentWithoutPlanEntry(info, date)
}

/**
 * The entries a stamped day is checked with (break rule, working time law, „gestempelt ohne Dienst“): as credited
 * (stampedDayEntries), and for a flexible person's stamped free day without the free code – its stamps count as
 * working time (stampsCountOnTop), so it is checked like a day without duty. Krank and the other absences stay.
 */
export function workedDayEntries<T extends DayEntry>(entries: T[], records: readonly RecordSpan[], flexible: boolean): T[] {
  const stamped = stampedDayEntries(entries, records, flexible)
  return flexible && records.length > 0 && stampsCountOnTop(stamped) ? withoutFreeDay(stamped) : stamped
}

/**
 * Minutes of the day's home-office entries that count on top of the clocked records: planned breaks (of the entries,
 * additional breaks, time off) are not counted, as in workedMinutes; minutes also covered by a closed record count
 * there only (once).
 */
export function homeOfficeMinutes(entries: DayEntry[], records: RecordSpan[]): number {
  const home = homeOfficeMask(entries)
  for (const record of records) if (record.end !== null) home.fill(0, record.start, record.end)
  return home.reduce((sum, minute) => sum + minute, 0)
}

/** Per minute of the day: 1 where a home-office entry counts (its planned breaks and time off left out). */
function homeOfficeMask(entries: DayEntry[]): Uint8Array {
  const home = new Uint8Array(24 * 60)
  for (const entry of entries) if (isHomeOffice(entry)) home.fill(1, entry.start!, entry.end!)
  for (const entry of entries) {
    const blank = entry.kind === 'break' || isTimeOff(entry)
    if (blank && entry.start !== null && entry.end !== null) home.fill(0, entry.start, entry.end)
    else if (entry.breakStart !== null && entry.breakEnd !== null) home.fill(0, entry.breakStart, entry.breakEnd)
  }
  return home
}

/**
 * The day's working time as spans: the closed records together with the home-office minutes (union). Its gaps are the
 * breaks taken (breakMinutes counts those of at least 15 minutes); without home office it is the closed records. Also
 * the stamped working time of the rest period hint (workingTimeLaw.ts).
 */
export function workSpans(records: RecordSpan[], entries: DayEntry[]): RecordSpan[] {
  const work = homeOfficeMask(entries)
  for (const record of records) if (record.end !== null) work.fill(1, record.start, record.end)
  const spans: RecordSpan[] = []
  for (let minute = 0; minute < work.length; minute++) {
    if (work[minute] !== 1) continue
    const start = minute
    while (minute < work.length && work[minute] === 1) minute++
    spans.push({ start, end: minute })
  }
  return spans
}

/**
 * What one day of the time tracking credits: the clocked records (creditedMinutes, with the planned breaks outside the
 * home office) plus the home-office minutes outside them. With automatic breaks the legal minimum break (§ 4 ArbZG)
 * follows the whole working time of the day (clocked + home office): what the breaks taken (gaps of the union, the
 * deducted break) leave missing is deducted as well. Without home-office entries it is creditedMinutes as before.
 */
export function dayCreditedMinutes(records: RecordSpan[], entries: DayEntry[], mode: BreakMode): number {
  const home = entries.filter(isHomeOffice)
  // A break entry inside a home-office entry is deducted from the home office, not a second time from the clocked part.
  const insideHome = (entry: DayEntry) => entry.kind === 'break' && entry.start !== null && entry.end !== null
    && home.some(other => other.start! <= entry.start! && entry.end! <= other.end!)
  const plannedBreak = plannedBreakMinutes(entries.filter(entry => !isHomeOffice(entry) && !insideHome(entry)))
  const clocked = creditedMinutes(records, mode, plannedBreak)
  const homeMinutes = homeOfficeMinutes(entries, records)
  if (mode === 'stamp' || homeMinutes === 0) {
    // A full-credit Fortbildung deducts its legal break whatever the break mode (fullCreditBreakMinutes): with stamped
    // breaks nobody clocks it, so it goes off the course's minutes here (those not clocked anyway).
    const legal = legalTrainingBreak(entries)
    const course = legal > 0 ? homeOfficeMinutes(entries.filter(isFullCreditTraining), records) : 0
    return clocked + homeMinutes - Math.min(legal, course)
  }
  const recorded = recordedMinutes(records)
  const taken = breakMinutes(workSpans(records, entries)) + (recorded - clocked)
  const missing = requiredBreakMinutes(recorded + homeMinutes) - taken
  return clocked + homeMinutes - Math.max(0, missing)
}

/** The legal break hint (stamped breaks): the breaks taken against the whole working time, clocked + home office. */
export function dayBreakRuleViolated(records: RecordSpan[], entries: DayEntry[]): boolean {
  return breakMinutes(workSpans(records, entries)) < requiredBreakMinutes(recordedMinutes(records) + homeOfficeMinutes(entries, records))
}

/**
 * „Erfasst“ of a day on the time pages: the clocked minutes, plus the home office counting as stamped – only on days of
 * the tracking range (`inRange` = usesRecords); outside it the day shows the plan as before.
 */
export function recordedDay(
  records: RecordSpan[], entries: DayEntry[], inRange: boolean,
): { homeOffice: { start: number; end: number; away?: true; training?: true }[]; recordedMinutes: number } {
  if (!inRange) return { homeOffice: [], recordedMinutes: recordedMinutes(records) }
  return {
    // Home office and away codes (Arzt, marked `away`; a full-credit Fortbildung also `training`) counting as stamped:
    // one line each.
    homeOffice: entries.filter(isHomeOffice).map(entry => ({
      start: entry.start!, end: entry.end!, ...(entry.homeOffice === true ? {} : { away: true as const }),
      ...(isFullCreditTraining(entry) ? { training: true as const } : {}),
    })),
    recordedMinutes: recordedMinutes(records) + homeOfficeMinutes(entries, records),
  }
}

/**
 * Today's worked time so far („Heute gearbeitet“): credited minutes and whether the day is still open – a record is
 * open (counted until now) or home office still lies ahead (counted up to now).
 */
export interface TodayWorked {
  minutes: number
  open: boolean
}

/**
 * Today so far: the records with an open one closed at `nowMinutes` (never before its start) and the entries with the
 * home office cut at `nowMinutes` (only its part before now counts). Open while a record is open or home office (outside
 * the closed records) still lies at or after now. null without records and without home office the whole day.
 */
function untilNow(
  records: RecordSpan[], entries: DayEntry[], nowMinutes: number,
): { spans: RecordSpan[]; entries: DayEntry[]; open: boolean } | null {
  if (records.length === 0 && homeOfficeMinutes(entries, []) === 0) return null
  const home = homeOfficeMask(entries)
  for (const record of records) if (record.end !== null) home.fill(0, record.start, record.end)
  const homeAhead = home.indexOf(1, nowMinutes) !== -1
  // The breaks are cut with the home office, so one inside it stays inside (deducted there, not from the clocked part).
  const cut = (entry: DayEntry): DayEntry[] => {
    if (!isHomeOffice(entry) && !(entry.kind === 'break' && entry.start !== null && entry.end !== null)) return [entry]
    return entry.start! >= nowMinutes ? [] : [{ ...entry, end: Math.min(entry.end!, nowMinutes) }]
  }
  return {
    spans: records.map(record => (record.end === null ? { start: record.start, end: Math.max(record.start, nowMinutes) } : record)),
    entries: homeAhead ? entries.flatMap(cut) : entries,
    open: homeAhead || records.some(record => record.end === null),
  }
}

/**
 * The planned breaks of the clocked part only as far as they lie before `now`: an open day has not reached a later break
 * yet (automatic breaks would otherwise deduct it in advance). Home-office entries and breaks inside them stay as given
 * (untilNow has cut them at now already when home office lies ahead).
 */
function breaksUntil(entries: DayEntry[], now: number): DayEntry[] {
  const home = entries.filter(isHomeOffice)
  const inHome = (entry: DayEntry) => home.some(other => other.start! < entry.end! && entry.start! < other.end!)
  return entries.flatMap((entry): DayEntry[] => {
    if (isHomeOffice(entry)) return [entry]
    if (entry.kind === 'break' && entry.start !== null && entry.end !== null) {
      if (inHome(entry)) return [entry]
      return entry.start >= now ? [] : [{ ...entry, end: Math.min(entry.end, now) }]
    }
    if (entry.breakStart !== null && entry.breakEnd !== null) {
      return [entry.breakStart >= now ? { ...entry, breakStart: null, breakEnd: null } : { ...entry, breakEnd: Math.min(entry.breakEnd, now) }]
    }
    return [entry]
  })
}

/**
 * „Heute gearbeitet“ and „mit heute“: today's worked time so far, credited as a finished day would be
 * (dayCreditedMinutes: records plus home office, breaks by the person's break mode). A record still open counts until
 * `nowMinutes` (Berlin time) and sets `open`, and so does home office still ahead: only its part before now counts
 * (home office 14–18 at 15:00 is 1 h, open; at 9:00 0 h, open; after 18:00 4 h). While open only the planned breaks
 * before now are deducted. null without any record and without home-office minutes the whole day. Today does not count
 * in the hours account yet (that stops yesterday).
 */
export function todayWorked(records: RecordSpan[], entries: DayEntry[], mode: BreakMode, nowMinutes: number): TodayWorked | null {
  const day = untilNow(records, entries, nowMinutes)
  if (day === null) return null
  return { minutes: dayCreditedMinutes(day.spans, day.open ? breaksUntil(day.entries, nowMinutes) : day.entries, mode), open: day.open }
}

/**
 * „Ist“ of today's row on the time page: the same kind of value as on the other days (recordedDay: clocked minutes plus
 * home office outside them, nothing deducted), an open record and the home office counted until `nowMinutes` (open
 * while either goes on, as todayWorked). Same null rule as todayWorked.
 */
export function todayRecorded(records: RecordSpan[], entries: DayEntry[], nowMinutes: number): TodayWorked | null {
  const day = untilNow(records, entries, nowMinutes)
  return day === null ? null : { minutes: recordedDay(day.spans, day.entries, true).recordedMinutes, open: day.open }
}
