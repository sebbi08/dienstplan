import { formatTime } from '#shared/domain/time'
import type { IsoDate } from '#shared/domain/types'
import type { HygieneMonthDto, HygieneMonthRemovedTickDto, HygieneMonthRowDto, HygieneMonthTickDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate } from '~/utils/format'

/**
 * A tick of the Hygieneplan's month as text (the cell's title and the office dialog): „Anna Probe, 9:40 – Türgriffe
 * desinfizieren“, for one entered in the office „… – nachgetragen von Lea Leitung am 18.12.2026“ (without a time typed,
 * no time), for one taken back „… – zurückgenommen von Lea Leitung am 19.12.2026“.
 */
export function hygieneTickText(tick: HygieneMonthTickDto | HygieneMonthRemovedTickDto): string {
  let text = de.hygiene.cellTitle(tick.name, tick.doneAt === null ? null : formatTime(tick.doneAt), tick.taskText)
  if (tick.entered) text += ` – ${de.hygiene.enteredNote(tick.entered.by, formatDate(tick.entered.on))}`
  if ('removed' in tick) text += ` – ${de.hygiene.removedNote(tick.removed.by, formatDate(tick.removed.on))}`
  return text
}

/**
 * Whether the office can tick the row's task after the fact on the day („Nachtragen“), as the server allows it: a task
 * still in the plan, a day the Löschfrist keeps up to today, and not done yet – a daily task on that day, a task due
 * once per week or longer in that day's period; „nach Bedarf“ any number of times.
 */
export function hygieneCanBackfill(month: HygieneMonthDto, row: HygieneMonthRowDto, date: IsoDate): boolean {
  if (row.archived || date < month.backfill.from || date > month.backfill.to) return false
  if (row.frequency === 'asNeeded') return true
  if (row.frequency === 'daily') return !row.cells[date]?.length
  return !row.done.some(period => period.from <= date && date <= period.to)
}
