import type { GroupChangeDto } from '#shared/types/api'

// „Gruppenwechsel planen“: the child's documents are chosen per document type (the groups of `documentGroups`, ticked
// with the CategoryPicker); the ticked ones („document:12“) are taken over, the unticked ones are to be submitted again.

type PlannedDocuments = Pick<GroupChangeDto, 'keep' | 'reviewDocumentIds'>

/** A change from before the choice per document: it asks for every required type (the whole section). */
export const isWholeSection = (change: PlannedDocuments | null): boolean =>
  change !== null && !change.keep.documents && change.reviewDocumentIds === null

/**
 * The documents ticked when the dialog opens: every one for a new change or one that keeps the documents; all but the
 * listed ones for a change with a list; for a whole-section change all but those of a required type (`requiredKeys`),
 * which is what it asks for (a required type without any document cannot be shown; the dialog says so).
 */
export function keptDocumentKeys(change: PlannedDocuments | null, allKeys: readonly string[], requiredKeys: ReadonlySet<string>): string[] {
  if (!change || change.keep.documents) return [...allKeys]
  if (change.reviewDocumentIds === null) return allKeys.filter(key => !requiredKeys.has(key))
  const notTaken = new Set(change.reviewDocumentIds.map(id => `document:${id}`))
  return allKeys.filter(key => !notTaken.has(key))
}

/**
 * The one box „Dokumente“ of a child without documents: ticked when the change keeps them, and when it named
 * documents that are all gone by now (nothing is left to submit again – saving keeps it that way instead of turning
 * it into a whole-section change).
 */
export const documentsBoxKept = (change: PlannedDocuments | null): boolean =>
  !change || change.keep.documents || change.reviewDocumentIds !== null

/**
 * What the dialog sends for the documents: all ticked = kept; else the unticked ones. A whole-section change stays one
 * while its documents are not touched (`touched`).
 */
export function documentsChoice(
  allKeys: readonly string[], kept: ReadonlySet<string>, change: PlannedDocuments | null, touched: boolean,
): { documents: boolean; reviewDocumentIds?: number[] } {
  if (isWholeSection(change) && !touched) return { documents: false }
  const notTaken = allKeys.filter(key => !kept.has(key))
  if (notTaken.length === 0) return { documents: true }
  return { documents: false, reviewDocumentIds: notTaken.map(key => Number(key.slice('document:'.length))) }
}

/** The names of the documents to submit again for the banner, each name once with its number: „Ärztliches Attest (2), Vertrag“. */
export function resubmitNames(names: readonly string[]): string {
  const counts = new Map<string, number>()
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
  return [...counts].map(([name, count]) => (count > 1 ? `${name} (${count})` : name)).join(', ')
}
