import type { CareFeeBulkChildDto, CareFeeDraftDto } from '../types/api'
import type { CareFeeLetterContent } from './careFees'

/**
 * „Bescheinigungen drucken“ (docs/BETRIEB.md): the rules of the page's list – what is ticked at first, what needs a look
 * and what a child's letter will be. The figures and the letters themselves come from the server.
 */

/** The most letters on one common print page (PDF_PATH in server/utils/pdf.ts). */
export const CARE_FEE_BATCH_MAX = 300

/** What a ticked child gets: its printed letter again, or a new one (`recompute`: in place of the printed one). */
export type BulkLetterKind = 'stored' | 'new' | 'replace'
export function bulkLetterKind(child: Pick<CareFeeBulkChildDto, 'letter' | 'locked'>, recompute: boolean): BulkLetterKind {
  if (!child.letter) return 'new'
  return recompute && !child.locked ? 'replace' : 'stored'
}

/**
 * Whether „neu berechnen“ holds for the child: `ticks` names the letter that was the child's when it was ticked. Another
 * letter since (replaced by hand in the dialog, or deleted) and the tick is void – nobody asked to replace that one.
 */
export const recomputes = (child: Pick<CareFeeBulkChildDto, 'childId' | 'letter'>, ticks: ReadonlyMap<number, number>): boolean =>
  child.letter !== null && ticks.get(child.childId) === child.letter.id

/**
 * What a child that failed replaces when it is tried again: the letter it was to replace then, if it still is the child's
 * letter; else nothing, and the letter there now prints as it is.
 */
export const retryReplaceId = (replaceLetterId: number | null, child: Pick<CareFeeBulkChildDto, 'letter'> | undefined): number | null =>
  replaceLetterId !== null && child?.letter?.id === replaceLetterId ? replaceLetterId : null

/** The first names of a list and how many more there are („Mia Sonne, Ole Kern, Ada Wolf und 5 weitere“). */
export const REPLACE_NAMES_MAX = 3
export function firstNames(names: readonly string[]): { shown: string[]; more: number } {
  // One more name is as short as „und 1 weiteres“.
  const shown = names.length <= REPLACE_NAMES_MAX + 1 ? names.slice() : names.slice(0, REPLACE_NAMES_MAX)
  return { shown, more: names.length - shown.length }
}

/** Whether the computed letter has something to check before it is printed (the yellow hints of the letter's dialog). */
export function hasBulkWarnings(warnings: CareFeeDraftDto['warnings']): boolean {
  return warnings.noCareType || warnings.noPeriod || warnings.missingMonths.length > 0 || warnings.mixedMeals || warnings.careTypeChanged
    || warnings.movedIn !== null || warnings.movedOut !== null
}

/** Whether a new letter can be made or the printed one printed again (a Sperrvermerk: only the printed one). */
export const bulkSelectable = (child: Pick<CareFeeBulkChildDto, 'letter' | 'locked'>): boolean => child.letter !== null || !child.locked

/**
 * „Bitte prüfen“: only for a letter that would be made new – one already printed was looked at then and prints as it is.
 * `tooLong`: the computed letter does not fit on its page (measured by the page).
 */
export function needsCheck(child: CareFeeBulkChildDto, recompute: boolean, tooLong: boolean): boolean {
  return bulkLetterKind(child, recompute) !== 'stored' && (tooLong || hasBulkWarnings(child.warnings))
}

/** The children ticked when the list opens: everyone who can be printed without a look. */
export function firstBulkSelection(children: readonly CareFeeBulkChildDto[], tooLong: ReadonlySet<number>): Set<number> {
  return new Set(children.filter(child => bulkSelectable(child) && !needsCheck(child, false, tooLong.has(child.childId))).map(child => child.childId))
}

/** The values the list shows: those of the letter that would be printed. */
export const bulkContent = (child: CareFeeBulkChildDto, recompute: boolean): CareFeeLetterContent =>
  bulkLetterKind(child, recompute) === 'stored' ? child.letter!.content : child.content

/** The ids in portions of one common print page each. */
export function bulkPortions(ids: readonly number[]): number[][] {
  const portions: number[][] = []
  for (let at = 0; at < ids.length; at += CARE_FEE_BATCH_MAX) portions.push(ids.slice(at, at + CARE_FEE_BATCH_MAX))
  return portions
}
export const bulkPrintPath = (ids: readonly number[]): string => `/print/children/care-fees/batch?ids=${ids.join(',')}`
