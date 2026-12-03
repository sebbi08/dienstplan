import type { CodeKey, EntryKind } from './types'
import { isTargetGapCode } from './warnings'

/**
 * What „Nur Dienste löschen“ removes from the plan (user decision 2026-12-03): shifts, special shifts, extra breaks and
 * VZ/Büro (with times, as a whole day, in home office). Every other code stays: Urlaub, Krank, Fortbildung, Schließtag,
 * Feiertag … and Arzt (an appointment, not planning). The server also keeps closure bookings and what an appointment
 * entered (server/services/entries.ts, clearDuties), which the plan's entries do not carry.
 */
export function isClearableDuty(entry: { kind: EntryKind; codeKey: CodeKey | null }): boolean {
  return entry.kind === 'code' ? isTargetGapCode(entry.codeKey) : true
}
