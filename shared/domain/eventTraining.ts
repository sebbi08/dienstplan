import { isFullDayTimed } from './balance'
import { eventLastDay } from './calendarEvents'
import { dateRange } from './dates'
import { isHolidayIn } from './holidays'
import { EMPLOYMENT_BAN_CODE, MATERNITY_CODE, isPrivateCode } from './maternity'
import { isEmployedOn, type EmploymentInfo } from './targets'
import { shiftBreakCheck } from './timeRecords'
import type { CodeKey, DomainEntry, IsoDate, Minutes } from './types'

/**
 * Pflichttermin as Fortbildung („Ist eine Fortbildung – im Dienstplan eintragen“, server/services/eventTraining.ts): each
 * participant gets a plan entry „Fortbildung“ with the appointment's time on each of its days, unless the day is taken
 * (TrainingSkipReason). These are the rules both the saving and the plan's hint („Fortbildung nicht eingetragen“) use.
 */

/**
 * Why a participant gets no Fortbildung on a day; the order of the checks is trainingSkipReason's. `sick`, `maternity`
 * and `parental_leave` tell a reason about health or family: only for whoever may see sicknesses (employees.sickness),
 * everybody else gets `absent` (visibleSkipReason). `removed`: the day's Fortbildung from this appointment was removed
 * by hand (eventTraining.ts, never from trainingSkipReason).
 */
export type TrainingSkipReason =
  | 'not_employed' | 'holiday' | 'closure' | 'leave' | 'absent' | 'sick' | 'maternity' | 'parental_leave' | 'elsewhere'
  | 'training' | 'conflict' | 'removed'

/** The reasons only a viewer of sicknesses learns; everybody else reads „abwesend“. */
const PRIVATE_REASONS: readonly TrainingSkipReason[] = ['sick', 'maternity', 'parental_leave']

/** The reason as the viewer may read it: Krank, Mutterschutz, Elternzeit only with employees.sickness, else „abwesend“. */
export function visibleSkipReason(reason: TrainingSkipReason, maySeeSickness: boolean): TrainingSkipReason {
  return !maySeeSickness && PRIVATE_REASONS.includes(reason) ? 'absent' : reason
}

/** Leave codes named „Urlaub“ in the list of skipped days (the plan editor sees them as such anyway). */
const LEAVE_KEYS: readonly CodeKey[] = ['vacation', 'special_leave', 'overtime_off']

/**
 * The days an appointment's Fortbildung entries go on: every day from its first to its last, the weekend included (a
 * course on a Saturday is working time); a day a person is away is left out with its reason (trainingSkipReason).
 */
export function trainingDays(event: { date: IsoDate; endDate: IsoDate | null }): IsoDate[] {
  return dateRange(event.date, eventLastDay(event))
}

/** An entry of the person's day as the check reads it. */
export type TrainingDayEntry = Pick<DomainEntry, 'kind' | 'codeKey' | 'creditMode' | 'start' | 'end'> & {
  /** Planned in another facility (a help-out): the day belongs to that plan. */
  helpFacilityId?: number | null
  /** Booked by a closure (Schließzeit). */
  closureId?: number | null
  /**
   * The person's booking of a closure in „Schließtag“ mode (closures.mode 'closure_day'): no reason – the Fortbildung
   * goes in beside it and the Schließtag stays in the background (missing = no; the booking of an „Urlaub“ closure keeps
   * the day free as before).
   */
  closureDay?: boolean
}

export interface TrainingDay {
  date: IsoDate
  info: EmploymentInfo
  /** The person's entries of the day, without those made from this appointment. */
  entries: TrainingDayEntry[]
  /** The appointment's time. */
  span: { start: Minutes; end: Minutes }
  /**
   * The day lies in a Mutterschutz/Beschäftigungsverbot booked in the plan (a long absence, server/services/longAbsence.ts),
   * also where its code is not in the cell – e.g. a Saturday, which the booking leaves free (missing = no).
   */
  bookedMaternity?: boolean
}

/** A long absence or a full Elternzeit on the day (no plan entry is stored for them), with its reason. */
function longAbsence(info: EmploymentInfo, date: IsoDate): TrainingSkipReason | null {
  const long = (info.longAbsences ?? []).find(period => period.start <= date && (period.end === null || date <= period.end))
  if (long) return long.reason === 'other' ? 'absent' : 'sick'
  const parental = (info.parentalLeaves ?? []).some(period => period.start <= date && date <= period.end && period.partTimeWeeklyMinutes === null)
  return parental ? 'parental_leave' : null
}

/** Krank and Kind krank tell `sick`, Mutterschutz and Beschäftigungsverbot `maternity` (visibleSkipReason masks both). */
function privateReason(codeKey: CodeKey | null): TrainingSkipReason {
  return codeKey === MATERNITY_CODE || codeKey === EMPLOYMENT_BAN_CODE ? 'maternity' : 'sick'
}

/**
 * Why the participant gets no Fortbildung on the day, or null when it can go in: not employed (yet or any more), helping
 * out in another facility, a public holiday of the home facility, the person's closure booking (Schließzeit, Schließtag
 * – a facility closure the person works in, e.g. a pädagogischer Tag, is no reason; nor is the booking of a closure in
 * „Schließtag“ mode, closureDay: the day is checked as if it were not there), a long absence (Langzeitkrank,
 * Kur/Reha: `sick`, Sonstiges: `absent`), a full Elternzeit, a booked Mutterschutz (`maternity`, every day of it) or a
 * private code (Krank, Kind krank: `sick`; Mutterschutz, Beschäftigungsverbot: `maternity`), a Fortbildung already entered, an absence without times (Urlaub, Schule …), and –
 * `conflict` – a whole Büro/VZ day or an entry whose time overlaps the appointment's. Other entries stay and the
 * Fortbildung goes in beside them. Weekends are days like any other.
 */
export function trainingSkipReason(day: TrainingDay): TrainingSkipReason | null {
  const { date, info, span } = day
  // A Schließtag booking stays in the background: the Fortbildung goes in beside it.
  const entries = day.entries.filter(entry => entry.closureDay !== true)
  if (!isEmployedOn(info, date)) return 'not_employed'
  if (entries.some(entry => entry.helpFacilityId != null)) return 'elsewhere'
  if (isHolidayIn(date, info.holidays)) return 'holiday'
  if (entries.some(entry => entry.closureId != null)) return 'closure'
  const away = longAbsence(info, date)
  if (away) return away
  if (day.bookedMaternity) return 'maternity'
  const personal = entries.find(entry => isPrivateCode(entry.codeKey))
  if (personal) return privateReason(personal.codeKey)
  if (entries.some(entry => entry.codeKey === 'training')) return 'training'
  const untimed = entries.find(entry => entry.kind === 'code' && entry.start === null && !isFullDayTimed(entry))
  if (untimed) {
    if (untimed.codeKey !== null && LEAVE_KEYS.includes(untimed.codeKey)) return 'leave'
    if (untimed.codeKey === 'closure_day') return 'closure'
    if (untimed.codeKey === 'holiday') return 'holiday'
    return 'absent'
  }
  const overlaps = entries.some(entry => isFullDayTimed(entry) || (entry.kind !== 'break' && entry.start !== null
    && entry.end !== null && entry.start < span.end && span.start < entry.end))
  return overlaps ? 'conflict' : null
}

/**
 * The appointment's break for its Fortbildung entries (von–bis, optional): both or neither (400 event_training_break),
 * inside the time (event_training_break), and at least the legal break for the time without it – 30 minutes over 6 hours,
 * 45 over 9, parts under 15 minutes not counting (§ 4 ArbZG, shiftBreakCheck; event_training_break_short). Null = fine.
 */
export function trainingBreakError(
  span: { start: Minutes; end: Minutes }, pause: { start: Minutes | null; end: Minutes | null },
): 'event_training_break' | 'event_training_break_short' | null {
  if (pause.start === null && pause.end === null) return null
  if (pause.start === null || pause.end === null) return 'event_training_break'
  if (!(span.start < pause.start && pause.start < pause.end && pause.end < span.end)) return 'event_training_break'
  return shiftBreakCheck({ start: span.start, end: span.end, breakStart: pause.start, breakEnd: pause.end }).ok
    ? null
    : 'event_training_break_short'
}

/**
 * Rights: an appointment whose Fortbildung goes into the plan is made, changed or deleted only by whoever may also edit
 * the plan (plan.edit), on top of the Pflichttermin's rights; the server refuses it with 403 too.
 */
export function mayChangeTrainingEvent(isTraining: boolean, mayPlan: boolean): boolean {
  return !isTraining || mayPlan
}
