import type { ClosureOnlyLeave } from '#shared/domain/closureOnlyLeave'
import type { LeaveAccount } from '#shared/domain/leave'
import { de } from '~/locales/de'

/** What the lists show for „Urlaub nur an Schließtagen“ in a year: a short line, the full sentence, and whether it warns. */
export interface ClosureOnlyNotice {
  short: string
  full: string
  warn: boolean
}

/**
 * The days up to the statutory minimum still free („Muss noch … zusätzlich frei bekommen“): the warning shows only while
 * there are some (no double grant).
 */
export function openShortfall(counted: ClosureOnlyLeave, account: Pick<LeaveAccount, 'available'>): number {
  return Math.min(counted.shortfall, Math.max(0, account.available))
}

/** The warning sentence: „Nur 15 Schließtage – gesetzlich stehen 20 Tage zu (Mindesturlaub). Muss noch 5 Tage …“. */
export function shortfallSentence(counted: ClosureOnlyLeave, open: number = counted.shortfall): string {
  return de.closureOnlyLeave.shortfall(counted.closureDays, counted.statutoryMinimum, open)
}

/**
 * The line of a year for the employee list and „Alle Anträge und Urlaube“: neutral while no closure is entered for the
 * year, the warning while some of the days up to the statutory minimum are still free, else nothing.
 */
export function closureOnlyNotice(year: number, counted: ClosureOnlyLeave | null, account: Pick<LeaveAccount, 'available'>): ClosureOnlyNotice | null {
  if (!counted) return null
  if (!counted.closuresEntered) return { short: de.closureOnlyLeave.listNotEntered(year), full: de.closureOnlyLeave.notEntered(year), warn: false }
  const open = openShortfall(counted, account)
  return open > 0
    ? { short: de.closureOnlyLeave.mustGet(open), full: `${shortfallSentence(counted, open)} ${de.closureOnlyLeave.shortfallHint}`, warn: true }
    : null
}
