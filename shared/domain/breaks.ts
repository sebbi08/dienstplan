import type { DomainEntry, Minutes } from './types'

export type BreakConflict = 'break_outside_work' | 'break_overlap'

/**
 * The „2. Pause“ the entry dialog shows for a duty: the first (by start) separate break entry of its day that lies
 * completely inside the duty. Further breaks inside it stay separate entries (their chips, „Zusätzliche Pause“). Null
 * for a break itself, an entry without times, or when there is none.
 */
export function secondBreakOf<T extends Pick<DomainEntry, 'kind' | 'start' | 'end'>>(
  dayEntries: T[], duty: Pick<DomainEntry, 'kind' | 'start' | 'end'>,
): T | null {
  if (duty.kind === 'break' || duty.start === null || duty.end === null) return null
  const inside = dayEntries.filter(entry => entry.kind === 'break' && entry.start !== null && entry.end !== null
    && duty.start! <= entry.start && entry.end <= duty.end!)
  return inside.sort((a, b) => a.start! - b.start!)[0] ?? null
}

function overlaps(start: Minutes, end: Minutes, otherStart: Minutes, otherEnd: Minutes): boolean {
  return start < otherEnd && otherStart < end
}

/**
 * Checks a break [start, end) against the entries of its day: it must lie completely inside one timed
 * working entry and must not overlap any other break (entry breaks and additional breaks).
 * `ignoreBreakOf` skips the current break of the entry whose break is being changed.
 */
export function breakConflict(
  dayEntries: DomainEntry[], start: Minutes, end: Minutes, options: { ignoreBreakOf?: DomainEntry } = {},
): BreakConflict | null {
  const working = dayEntries.filter(entry => entry.kind !== 'break' && entry.start !== null && entry.end !== null)
  if (!working.some(entry => entry.start! <= start && end <= entry.end!)) return 'break_outside_work'

  const otherBreaks: [Minutes, Minutes][] = []
  for (const entry of dayEntries) {
    if (entry.kind === 'break' && entry.start !== null && entry.end !== null) otherBreaks.push([entry.start, entry.end])
    else if (entry !== options.ignoreBreakOf && entry.breakStart !== null && entry.breakEnd !== null) {
      otherBreaks.push([entry.breakStart, entry.breakEnd])
    }
  }
  return otherBreaks.some(([otherStart, otherEnd]) => overlaps(start, end, otherStart, otherEnd)) ? 'break_overlap' : null
}
