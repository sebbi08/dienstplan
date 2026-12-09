import { weekday } from './dates'
import type { IsoDate, Minutes } from './types'

/** One weekday: both times null and not closed = not entered. */
export interface DayHours {
  open: Minutes | null
  close: Minutes | null
  closed: boolean
  /**
   * „Betreuung nur bis“: the children are cared for only until then although the house is open until `close`
   * (strictly between open and close; absent or null = until the Schließung). Only while the period of the hours
   * (careFrom/careTo) covers the date; the coverage warnings count to it, display and Personalschlüssel keep `close`.
   */
  careUntil?: Minutes | null
}

export interface OpeningHours {
  /** Monday to Friday. */
  days: DayHours[]
  /** Minimum number of staff at opening / until closing. */
  minAtOpening: number
  minAtClosing: number
  /**
   * „gilt von … bis …“ of the days' careUntil (both inclusive; absent or null: from always / until removed). Outside it
   * the careUntil values do not apply.
   */
  careFrom?: IsoDate | null
  careTo?: IsoDate | null
}

/** Weekday mask bits Monday to Friday. */
export const WEEKDAY_BITS = [1, 2, 4, 8, 16]
export const ALL_WEEKDAYS = 31

/** The entry of the date's weekday; null without hours or on a weekend. */
export function hoursOn(hours: OpeningHours | null, date: IsoDate): DayHours | null {
  if (hours === null) return null
  return hours.days[weekday(date)] ?? null
}

/** Opening and closing time set and not closed: the day's edges are checked. */
export function isEntered(day: DayHours | null): day is DayHours & { open: Minutes; close: Minutes } {
  return day !== null && !day.closed && day.open !== null && day.close !== null
}

/** Whether a weekday mask contains the date's weekday (never on a weekend). */
export function ruleAppliesOn(weekdays: number, date: IsoDate): boolean {
  const index = weekday(date)
  return index < WEEKDAY_BITS.length && (weekdays & WEEKDAY_BITS[index]!) !== 0
}

/** Whether the period of the „Betreuung nur bis“ values covers the date: no von = since always, no bis = open-ended. */
export function carePeriodCovers(hours: Pick<OpeningHours, 'careFrom' | 'careTo'>, date: IsoDate): boolean {
  return (hours.careFrom == null || hours.careFrom <= date) && (hours.careTo == null || date <= hours.careTo)
}

/**
 * The care end of these hours on the date („Betreuung nur bis“): the weekday's careUntil when the day is entered (not
 * closed), the value lies strictly between Öffnung and Schließung and the period covers the date; null otherwise (care
 * until the Schließung, or no entered day at all).
 */
export function careUntilOn(hours: OpeningHours | null, date: IsoDate): Minutes | null {
  const day = hoursOn(hours, date)
  if (hours === null || !isEntered(day) || day.careUntil == null) return null
  if (day.careUntil <= day.open || day.careUntil >= day.close) return null
  return carePeriodCovers(hours, date) ? day.careUntil : null
}

/** A weekday with an entry of its own: times or „geschlossen“ (a scope without one falls back to the facility's day). */
export function hasDayEntry(day: DayHours | null | undefined): day is DayHours {
  return day != null && (day.closed || day.open !== null || day.close !== null)
}

/**
 * The hours that apply to a group on a date: the group's own hours when it entered that weekday (times or closed),
 * otherwise the facility's (also for no group: `own` null). The care end and its period come with them: a group with
 * its own day never takes the facility's „Betreuung nur bis“.
 */
export function scopeHoursOn(facility: OpeningHours | null, own: OpeningHours | null | undefined, date: IsoDate): OpeningHours | null {
  return own != null && hasDayEntry(hoursOn(own, date)) ? own : facility
}

/**
 * Until when the coverage checks count on the date (the closing Rand-Warnung, the Mindestbesetzung nach Uhrzeit): the
 * care end where it applies, else the Schließung; null when the day is not entered or closed.
 */
export function coverageEndOn(hours: OpeningHours | null, date: IsoDate): Minutes | null {
  const day = hoursOn(hours, date)
  if (!isEntered(day)) return null
  return careUntilOn(hours, date) ?? day.close
}

/** The effective care end of a group (null = the facility) on a date: `coverageEndOn` of the hours that apply to it. */
export function effectiveCareEnd(facility: OpeningHours | null, own: OpeningHours | null | undefined, date: IsoDate): Minutes | null {
  return coverageEndOn(scopeHoursOn(facility, own, date), date)
}

/**
 * The hours with their „Betreuung nur bis“ fixed to one date, for checks without real dates (the week template editor
 * checks a weekday on a reference date): the care times without a period when the period covers `date`, none otherwise.
 */
export function careFixedOn(hours: OpeningHours, date: IsoDate): OpeningHours {
  const { careFrom: _from, careTo: _to, ...rest } = hours
  if (carePeriodCovers(hours, date)) return rest
  return { ...rest, days: hours.days.map(({ careUntil: _care, ...day }) => day) }
}
