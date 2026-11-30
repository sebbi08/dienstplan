import { contractShortfall, type ClosureOnlyLeave } from '#shared/domain/closureOnlyLeave'
import type { LeaveAccount } from '#shared/domain/leave'
import { de } from '~/locales/de'

/** What the lists show for „Urlaub nur an Schließtagen“ in a year: a short line, the full sentence, and whether it warns. */
export interface ClosureOnlyNotice {
  short: string
  full: string
  warn: boolean
}

/** The days up to the minimum or the contract still free: the warning shows only while there are some (no double grant). */
export function openShortfall(counted: ClosureOnlyLeave, account: Pick<LeaveAccount, 'available'>): number {
  return Math.min(counted.shortfall, Math.max(0, account.available))
}

/**
 * The warning sentence, naming its source: the contract („laut TVöD-Schalter der Einrichtung“, „laut Vertrag“, „laut
 * eingetragenem Urlaubsanspruch“) when that asks for more, else the statutory minimum („gesetzlich“).
 */
export function shortfallSentence(counted: ClosureOnlyLeave): string {
  return contractShortfall(counted)
    ? de.closureOnlyLeave.contractShortfall(counted.closureDays, counted.contractDays!, counted.contractSource, counted.shortfall)
    : de.closureOnlyLeave.shortfall(counted.closureDays, counted.statutoryMinimum, counted.shortfall)
}

/** Where the warning's source is changed: the facility's TVöD switch when it sets the target, else the person's setting. */
export function shortfallChange(counted: ClosureOnlyLeave): string {
  return de.closureOnlyLeave.shortfallChange(contractShortfall(counted) && counted.contractSource === 'tvoed')
}

/**
 * The line of a year for the employee list and „Alle Anträge und Urlaube“: neutral while no closure is entered for the
 * year, the warning while some of the days up to the minimum or the contract are still free, else nothing.
 */
export function closureOnlyNotice(year: number, counted: ClosureOnlyLeave | null, account: Pick<LeaveAccount, 'available'>): ClosureOnlyNotice | null {
  if (!counted) return null
  if (!counted.closuresEntered) return { short: de.closureOnlyLeave.listNotEntered(year), full: de.closureOnlyLeave.notEntered(year), warn: false }
  const open = openShortfall(counted, account)
  return open > 0
    ? { short: de.closureOnlyLeave.listShortfall(open), full: `${shortfallSentence(counted)} ${shortfallChange(counted)}`, warn: true }
    : null
}
