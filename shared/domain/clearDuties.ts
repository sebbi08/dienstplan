import type { CodeKey, EntryKind } from './types'
import { isTargetGapCode } from './warnings'

/** The most cells one request may write (POST /api/entries); „Nur Dienste löschen“ for a month says so before. */
export const MAX_APPLY_CELLS = 2000

/**
 * What „Nur Dienste löschen“ removes from the plan (user decision 2026-12-03): shifts, special shifts, extra breaks and
 * VZ/Büro (with times, as a whole day, in home office). Every other code stays: Urlaub, Krank, Fortbildung, Schließtag,
 * Feiertag … and Arzt (an appointment, not planning). The server also keeps closure bookings and what an appointment
 * entered (server/services/entries.ts, clearDuties), which the plan's entries do not carry.
 */
export function isClearableDuty(entry: { kind: EntryKind; codeKey: CodeKey | null }): boolean {
  return entry.kind === 'code' ? isTargetGapCode(entry.codeKey) : true
}

/**
 * The entries of one cell „Nur Dienste löschen“ removes. Without a group (`groupId` null) every duty (isClearableDuty);
 * with the group of a group view only the duties whose effective group it is (the entry's group, otherwise the person's
 * home group `homeGroupId`: none for a helper), as the group's attendance counts them. Breaks belong to no group: they go
 * with the cell's last duty, i.e. when something was removed and no other duty is left. `locked` entries (closure
 * bookings, what an appointment entered) are never removed and count as duties left.
 */
export function dutiesToClear<T extends { kind: EntryKind; codeKey: CodeKey | null; groupId?: number | null }>(
  cell: T[], homeGroupId: number | null, groupId: number | null, locked: (entry: T) => boolean = () => false,
): T[] {
  const candidates = cell.filter(entry => !locked(entry) && isClearableDuty(entry))
  if (groupId === null) return candidates
  const work = candidates.filter(entry => entry.kind !== 'break' && (entry.groupId ?? homeGroupId) === groupId)
  if (work.length === 0) return []
  const workLeft = cell.some(entry => entry.kind !== 'break' && isClearableDuty(entry) && !work.includes(entry))
  return workLeft ? work : [...work, ...candidates.filter(entry => entry.kind === 'break')]
}
