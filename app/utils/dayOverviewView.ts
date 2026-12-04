import type { DayOverview, SlotState } from '#shared/domain/dayOverview'
import { formatTime } from '#shared/domain/time'

/** The Tagesübersicht's colours in the order of its legend. */
export const OVERVIEW_LEGEND: SlotState[] = [
  'work', 'support', 'break', 'absent', 'prep_time', 'office', 'doctor', 'office_day', 'home_office', 'holiday', 'other',
]

/** The legend of a day: only the colours that occur in its time grid (in the legend's order). */
export function usedLegend(overview: Pick<DayOverview, 'rows'>): SlotState[] {
  const used = new Set(overview.rows.flatMap(row => row.states))
  return OVERVIEW_LEGEND.filter(state => used.has(state))
}

/** The label above a slot: full hours only, „7:00“ – on a narrow screen only the hour („7“), so the whole day fits. */
export function overviewTick(start: number, narrow: boolean): string {
  if (start % 60 !== 0) return ''
  return narrow ? String(start / 60) : formatTime(start)
}

/** The day before or after `date` among the month's `dates` (‹ › on phones); null at the month's first or last day. */
export function monthDayStep(dates: readonly string[], date: string, delta: 1 | -1): string | null {
  const index = dates.indexOf(date)
  return index === -1 ? null : dates[index + delta] ?? null
}
