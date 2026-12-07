import { daysInMonth, toIsoDate } from './dates'
import type { IsoDate } from './types'

/**
 * The last day of the month the box „Übersicht“ of the time page counts for „Dieser Monat“: the last day the hours
 * account counts „Stand heute“ (`until`: yesterday with time tracking, else today), at most the month end; null while
 * that lies before the month (a future month, or the 1st with time tracking).
 */
export function monthSpanUntil(year: number, month: number, until: IsoDate): IsoDate | null {
  if (until < toIsoDate(year, month, 1)) return null
  const monthEnd = toIsoDate(year, month, daysInMonth(year, month))
  return until < monthEnd ? until : monthEnd
}

/**
 * „Dieser Monat“: Ist − Soll (counted − target) of the time sheet's days the hours account counts, up to `until` – the
 * day deltas of the account, without bookings; for a whole month exactly the printed sheet's Differenz. Null without a
 * counted day.
 */
export function monthDelta(
  days: readonly { date: IsoDate; inBalance: boolean; counted: number; target: number }[], until: IsoDate | null,
): number | null {
  if (until === null) return null
  return days.filter(day => day.inBalance && day.date <= until).reduce((sum, day) => sum + day.counted - day.target, 0)
}
