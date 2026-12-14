import { CLOSURE_DAY, TRAINING, creditsFullDuration, isFullCreditTraining } from './balance'
import { formatTime } from './time'
import type { CodeKey, CreditMode, EntryKind, IsoDate, Minutes } from './types'

export function cellKey(employeeId: number, date: IsoDate): string {
  return `${employeeId}|${date}`
}

export function parseCellKey(key: string): { employeeId: number; date: IsoDate } {
  const [employeeId, date] = key.split('|')
  return { employeeId: Number(employeeId), date: date! }
}

export function noteKey(field: 'info1' | 'info2', date: IsoDate): string {
  return `${field}|${date}`
}

/**
 * Background color for a whole plan cell: a full-day code (e.g. Krank) always colors the cell;
 * timed codes (VZ, Büro) only when the cell holds nothing but codes.
 */
export function cellFillColor<C extends string>(
  entries: { kind: EntryKind; start: Minutes | null; color: C }[],
): C | null {
  const fullDay = entries.find(entry => entry.kind === 'code' && entry.start === null)
  if (fullDay) return fullDay.color
  if (entries.length > 0 && entries.every(entry => entry.kind === 'code')) return entries[0]!.color
  return null
}

type ShownEntry = {
  kind: EntryKind; codeKey: CodeKey | null; creditMode: CreditMode; start: Minutes | null; end: Minutes | null; label: string
  fullCredit?: boolean
}

/** A chip as shownCellEntries passes it on: on a Schließtag (closureDayTraining), counted in full (fullCreditCounts). */
export type ShownCellEntry<T> = T & { closureDayTraining?: true; fullCreditCounts?: true }

/** A Fortbildung with times (entered by hand or made from a Pflichttermin). */
export function isTimedTraining(entry: { kind: EntryKind; codeKey: CodeKey | null; start: Minutes | null; end: Minutes | null }): boolean {
  return entry.kind === 'code' && entry.codeKey === TRAINING && entry.start !== null && entry.end !== null
}

/**
 * The entries a plan cell shows as chips (the plan and its printout/PDF, the tablet's plan, the phone's day list,
 * „Mein Dienstplan“). A Fortbildung with times on a Schließtag – a Pflichttermin as Fortbildung over a closure day
 * (server/services/eventTraining.ts) – shows only its time („9:00–16:00“, marked closureDayTraining for the hint); the
 * Schließtag stays in the background: no chip, only the cell's color (cellFillColor of all entries). The Termin's title
 * stands in the Info column for its audience. A full-credit Fortbildung is marked fullCreditCounts when the day really
 * credits it in full (creditsFullDuration: not when Urlaub, Krank or a whole Büro day decides the day) – the chip's
 * „(volle Dauer)“. Any other cell is shown as it is. The data is unchanged: hours, warnings and the change log read every
 * entry.
 */
export function shownCellEntries<T extends ShownEntry>(entries: T[]): ShownCellEntry<T>[] {
  const counted = creditsFullDuration(entries)
  const marked = (entry: T): ShownCellEntry<T> => (counted && isFullCreditTraining(entry) ? { ...entry, fullCreditCounts: true as const } : entry)
  if (!entries.some(isTimedTraining) || !entries.some(entry => entry.kind === 'code' && entry.codeKey === CLOSURE_DAY)) {
    return counted ? entries.map(marked) : entries
  }
  return entries.filter(entry => entry.codeKey !== CLOSURE_DAY).map(entry => (isTimedTraining(entry)
    ? { ...marked(entry), label: `${formatTime(entry.start!)}–${formatTime(entry.end!)}`, closureDayTraining: true as const }
    : entry))
}
