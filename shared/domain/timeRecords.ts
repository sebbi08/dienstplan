import { netMinutes, type TimeSpan } from './time'
import type { IsoDate, Minutes } from './types'

/** A clocked period of one day; end null = still clocked in. */
export interface RecordSpan {
  start: Minutes
  end: Minutes | null
}

function closed(records: RecordSpan[]): { start: Minutes; end: Minutes }[] {
  return records
    .filter((record): record is { start: Minutes; end: Minutes } => record.end !== null)
    .sort((a, b) => a.start - b.start)
}

/** Worked minutes of one day: the sum of its closed records (gaps are breaks, open records count 0). */
export function recordedMinutes(records: RecordSpan[]): number {
  return closed(records).reduce((sum, record) => sum + (record.end - record.start), 0)
}

/** Only interruptions of at least 15 minutes count as legal break parts (§ 4 ArbZG). */
export const BREAK_MIN_GAP = 15

export function breakMinutes(records: RecordSpan[]): number {
  const sorted = closed(records)
  let total = 0
  for (let index = 1; index < sorted.length; index++) {
    const gap = sorted[index]!.start - sorted[index - 1]!.end
    if (gap >= BREAK_MIN_GAP) total += gap
  }
  return total
}

/** Minimum break by § 4 ArbZG for the given working time: more than 6 h → 30 min, more than 9 h → 45 min. */
export function requiredBreakMinutes(workedMinutes: number): number {
  return workedMinutes > 9 * 60 ? 45 : workedMinutes > 6 * 60 ? 30 : 0
}

/** Only a hint; nothing is deducted. */
export function breakRuleViolated(records: RecordSpan[]): boolean {
  return breakMinutes(records) < requiredBreakMinutes(recordedMinutes(records))
}

const berlinClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

/** Current date and minute of the day in Europe/Berlin (stamps never use the device clock). */
export function nowInBerlin(now: Date): { date: IsoDate; minutes: Minutes } {
  const parts = Object.fromEntries(berlinClock.formatToParts(now).map(part => [part.type, part.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) }
}

/**
 * Working time of a planned shift and whether its breaks meet § 4 ArbZG: its own break and `extraBreaks` (the „2. Pause“
 * of the entry dialog, inside the shift, not overlapping) are taken off the working time and count together for the
 * legal minimum, each only when it is at least 15 minutes long.
 */
export function shiftBreakCheck(
  span: TimeSpan, extraBreaks: { start: Minutes; end: Minutes }[] = [],
): { worked: number; required: number; ok: boolean } {
  const own = span.breakStart !== null && span.breakEnd !== null ? [span.breakEnd - span.breakStart] : []
  const lengths = [...own, ...extraBreaks.map(pause => pause.end - pause.start)]
  const worked = netMinutes(span) - extraBreaks.reduce((sum, pause) => sum + pause.end - pause.start, 0)
  const required = requiredBreakMinutes(worked)
  const counted = lengths.reduce((sum, length) => sum + (length >= BREAK_MIN_GAP ? length : 0), 0)
  return { worked, required, ok: counted >= required }
}
