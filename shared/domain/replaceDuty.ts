import { breakConflict } from './breaks'
import type { DomainEntry } from './types'

const isDuty = (entry: DomainEntry): boolean => entry.kind === 'shift' || entry.kind === 'special'
const overlaps = (entry: DomainEntry, start: number, end: number): boolean =>
  entry.start !== null && entry.end !== null && entry.start < end && start < entry.end

/**
 * Whether `added` is the same duty as `existing` chosen again (same kind, times and break): the cell is then left
 * untouched, keeping the entry's note, home office and group (review ruling 2026-12-04).
 */
export function sameDuty(existing: DomainEntry, added: DomainEntry): boolean {
  return existing.kind === added.kind && existing.start === added.start && existing.end === added.end
    && existing.breakStart === added.breakStart && existing.breakEnd === added.breakEnd
}

/**
 * „Dienst ändern: einfach den neuen Dienst wählen“ (decision 2026-12-04): which entries of a cell a newly added shift
 * or Sonderdienst replaces. Those are the cell's shifts and Sonderdienste that overlap its time (their own break goes
 * with them), and the separate breaks that lay inside one of them and no longer fit the day (breakConflict: outside
 * every remaining or new duty, or overlapping the new duty's own break), so no break is left without its duty.
 * Everything else stays: timed codes (Büro, VZ, Arzt …) and full-day absences are no shifts, a duty without overlap is
 * added beside (a split shift), and a break or a timed code being added replaces nothing. Whatever stays must still
 * keep the overlap rules with the new duty (checked by the caller as before).
 */
export function dutiesReplacedBy<T extends DomainEntry>(day: T[], added: DomainEntry): T[] {
  if (!isDuty(added) || added.start === null || added.end === null) return []
  const { start, end } = added
  const duties = day.filter(entry => isDuty(entry) && overlaps(entry, start, end))
  if (duties.length === 0) return []
  const inReplaced = (entry: T) => duties.some(duty => duty.start! <= entry.start! && entry.end! <= duty.end!)
  const breaks = day.filter(entry => entry.kind === 'break' && entry.start !== null && entry.end !== null && inReplaced(entry))
    .sort((a, b) => a.start! - b.start!)
  const gone = new Set<T>([...duties, ...breaks])
  let after: DomainEntry[] = [...day.filter(entry => !gone.has(entry)), added]
  for (const pause of breaks) {
    if (breakConflict(after, pause.start!, pause.end!) === null) {
      gone.delete(pause)
      after = [...after, pause]
    }
  }
  return day.filter(entry => gone.has(entry))
}
