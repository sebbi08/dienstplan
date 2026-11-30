import { isFullDayTimed } from './balance'
import { eventLastDay } from './calendarEvents'
import { dateRange, isWeekend } from './dates'
import { isHolidayIn } from './holidays'
import { isPrivateCode } from './maternity'
import { isEmployedOn, type EmploymentInfo } from './targets'
import type { CodeKey, DomainEntry, IsoDate, Minutes } from './types'

/**
 * Pflichttermin as Fortbildung („Ist eine Fortbildung – im Dienstplan eintragen“, server/services/eventTraining.ts): each
 * participant gets a plan entry „Fortbildung“ with the appointment's time on each of its days, unless the day is taken
 * (TrainingSkipReason). These are the rules both the saving and the plan's hint („Fortbildung nicht eingetragen“) use.
 */

/** Why a participant gets no Fortbildung on a day; the order of the checks is trainingSkipReason's. */
export type TrainingSkipReason =
  | 'not_employed' | 'holiday' | 'closure' | 'leave' | 'absent' | 'elsewhere' | 'training' | 'conflict'

/** Leave codes named „Urlaub“ in the list of skipped days (the plan editor sees them as such anyway). */
const LEAVE_KEYS: readonly CodeKey[] = ['vacation', 'special_leave', 'overtime_off']

/**
 * The days an appointment's Fortbildung entries go on: every day from its first to its last, but a longer appointment
 * spanning a weekend leaves out Saturday and Sunday (one lying only on weekend days keeps them).
 */
export function trainingDays(event: { date: IsoDate; endDate: IsoDate | null }): IsoDate[] {
  const days = dateRange(event.date, eventLastDay(event))
  const weekdays = days.filter(day => !isWeekend(day))
  return weekdays.length > 0 ? weekdays : days
}

/** An entry of the person's day as the check reads it. */
export type TrainingDayEntry = Pick<DomainEntry, 'kind' | 'codeKey' | 'creditMode' | 'start' | 'end'> & {
  /** Planned in another facility (a help-out): the day belongs to that plan. */
  helpFacilityId?: number | null
  /** Booked by a closure (Schließzeit). */
  closureId?: number | null
}

export interface TrainingDay {
  date: IsoDate
  info: EmploymentInfo
  /** A closure (Schließzeit or Schließtag) of the facility lies on the day. */
  closure: boolean
  /** The person's entries of the day, without those made from this appointment. */
  entries: TrainingDayEntry[]
  /** The appointment's time. */
  span: { start: Minutes; end: Minutes }
}

/** A long absence or a full Elternzeit on the day (no plan entry is stored for them). */
function longAbsent(info: EmploymentInfo, date: IsoDate): boolean {
  return (info.longAbsences ?? []).some(period => period.start <= date && (period.end === null || date <= period.end))
    || (info.parentalLeaves ?? []).some(period => period.start <= date && date <= period.end && period.partTimeWeeklyMinutes === null)
}

/**
 * Why the participant gets no Fortbildung on the day, or null when it can go in: not employed (yet or any more), helping
 * out in another facility, a public holiday of the home facility, a closure, a long absence / full Elternzeit or a
 * private code (Krank, Kind krank, Mutterschutz, Beschäftigungsverbot – all „abwesend“, never told apart), a Fortbildung
 * already entered, an absence without times (Urlaub, Schließtag, Feiertag, Schule …), and – `conflict` – a whole Büro/VZ
 * day or an entry whose time overlaps the appointment's. Other entries stay and the Fortbildung goes in beside them.
 */
export function trainingSkipReason(day: TrainingDay): TrainingSkipReason | null {
  const { date, info, entries, span } = day
  if (!isEmployedOn(info, date)) return 'not_employed'
  if (entries.some(entry => entry.helpFacilityId != null)) return 'elsewhere'
  if (isHolidayIn(date, info.holidays)) return 'holiday'
  if (day.closure || entries.some(entry => entry.closureId != null)) return 'closure'
  if (longAbsent(info, date) || entries.some(entry => isPrivateCode(entry.codeKey))) return 'absent'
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
 * Rights: an appointment whose Fortbildung goes into the plan is made, changed or deleted only by whoever may also edit
 * the plan (plan.edit), on top of the Pflichttermin's rights; the server refuses it with 403 too.
 */
export function mayChangeTrainingEvent(isTraining: boolean, mayPlan: boolean): boolean {
  return !isTraining || mayPlan
}
