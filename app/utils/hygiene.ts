import { formatTime } from '#shared/domain/time'
import type { HygieneMonthTickDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate } from '~/utils/format'

/**
 * A tick of the Hygieneplan's month as text (the cell's title and the office dialog): „Anna Probe, 9:40 – Türgriffe
 * desinfizieren“, for one entered in the office „… – nachgetragen von Lea Leitung am 18.12.2026“ (without a time typed,
 * no time).
 */
export function hygieneTickText(tick: HygieneMonthTickDto): string {
  const text = de.hygiene.cellTitle(tick.name, tick.doneAt === null ? null : formatTime(tick.doneAt), tick.taskText)
  return tick.entered ? `${text} – ${de.hygiene.enteredNote(tick.entered.by, formatDate(tick.entered.on))}` : text
}
