import type { GroupChangeDto } from '#shared/types/api'

// „Gruppenwechsel planen“: the child's documents are chosen per document type (the groups of `documentGroups`, ticked
// with the CategoryPicker); the ticked ones („document:12“) are taken over, the unticked ones are to be submitted again.

type PlannedDocuments = Pick<GroupChangeDto, 'keep' | 'reviewDocumentIds'>

/**
 * The documents ticked when the dialog opens: every one for a new change or one that keeps the documents; all but the
 * listed ones for a change with a list; none for a change from before the choice per document (the whole section).
 */
export function keptDocumentKeys(change: PlannedDocuments | null, allKeys: readonly string[]): string[] {
  if (!change || change.keep.documents) return [...allKeys]
  if (change.reviewDocumentIds === null) return []
  const notTaken = new Set(change.reviewDocumentIds.map(id => `document:${id}`))
  return allKeys.filter(key => !notTaken.has(key))
}

/**
 * What the dialog sends for the documents: all ticked = kept; else the unticked ones. A change from before the choice
 * per document stays a whole-section change while its documents are not touched (`touched`).
 */
export function documentsChoice(
  allKeys: readonly string[], kept: ReadonlySet<string>, change: PlannedDocuments | null, touched: boolean,
): { documents: boolean; reviewDocumentIds?: number[] } {
  const notTaken = allKeys.filter(key => !kept.has(key))
  if (notTaken.length === 0) return { documents: true }
  if (change && !change.keep.documents && change.reviewDocumentIds === null && !touched) return { documents: false }
  return { documents: false, reviewDocumentIds: notTaken.map(key => Number(key.slice('document:'.length))) }
}
