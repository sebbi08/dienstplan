import { eq, inArray } from 'drizzle-orm'
import type { IsoDate } from '../../shared/domain/types'
import type { Db } from '../db/client'
import { childDocuments, children } from '../db/schema'
import { clearedReviews, type ChildRow } from '../lib/childRecord'
import { listDocumentTypes } from './documentTypes'

/**
 * Per child of `since` (the marker's day per marked child): the document types with a document uploaded since that
 * day. The one rule behind the markers that ask for documents again: a type is stale while it has none.
 */
function typesUploadedSince(db: Db, since: Map<number, IsoDate>): Map<number, Set<number>> {
  const uploaded = new Map<number, Set<number>>([...since.keys()].map(childId => [childId, new Set()]))
  if (since.size === 0) return uploaded
  const documents = db.select({ childId: childDocuments.childId, typeId: childDocuments.documentTypeId, uploadedAt: childDocuments.uploadedAt })
    .from(childDocuments).where(inArray(childDocuments.childId, [...since.keys()])).all()
  for (const document of documents) {
    // uploaded_at is a UTC timestamp: its date part is compared with the calendar date of the marker.
    if (document.uploadedAt.slice(0, 10) >= since.get(document.childId)!) uploaded.get(document.childId)!.add(document.typeId)
  }
  return uploaded
}

/** Per marked child the stale ones of `typeIds`, which include those without any document. */
function staleTypes(db: Db, since: Map<number, IsoDate>, typeIds: number[]): Map<number, number[]> {
  const uploaded = typesUploadedSince(db, since)
  return new Map([...since.keys()].map(childId => [childId, typeIds.filter(typeId => !uploaded.get(childId)!.has(typeId))]))
}

/** The marker's day of the rows that have one. */
function markedSince<Row extends { id: number }>(rows: Row[], day: (row: Row) => IsoDate | null): Map<number, IsoDate> {
  return new Map(rows.flatMap((row): [number, IsoDate][] => {
    const since = day(row)
    return since === null ? [] : [[row.id, since]]
  }))
}

/** A document a documents marker names, with its upload time when the marker was set (null: not known). */
interface ReviewEntry { id: number; uploadedAt: string | null }

/** The documents a documents marker names (`documents_review_ids`); null = the whole section. */
function reviewEntriesOf(row: Pick<ChildRow, 'documentsReviewIds'>): ReviewEntry[] | null {
  if (row.documentsReviewIds === null) return null
  return (JSON.parse(row.documentsReviewIds) as (number | ReviewEntry)[])
    .map(entry => (typeof entry === 'number' ? { id: entry, uploadedAt: null } : entry))
}

/**
 * The stored list of a documents marker set by a change that names documents (`reviewDocumentIds`, JSON ids; null =
 * the whole section, stays null): each of the child's listed documents with its upload time now, so only a newer
 * upload settles it – also a document uploaded on or after the change day itself.
 */
export function reviewListAtApply(db: Db, childId: number, reviewDocumentIds: string | null): string | null {
  if (reviewDocumentIds === null) return null
  const ids = JSON.parse(reviewDocumentIds) as number[]
  const rows = ids.length === 0 ? [] : db.select({ id: childDocuments.id, childId: childDocuments.childId, uploadedAt: childDocuments.uploadedAt })
    .from(childDocuments).where(inArray(childDocuments.id, ids)).all()
  return JSON.stringify(ids.flatMap(id => rows.filter(row => row.id === id && row.childId === childId)
    .map((row): ReviewEntry => ({ id: row.id, uploadedAt: row.uploadedAt }))))
}

type MarkedRow = Pick<ChildRow, 'id' | 'documentsReviewSince' | 'documentsReviewIds'>

/**
 * The "documents" marker of the rows, per child with the marker (others are not in the result): `typeIds` the stale
 * document types, `documentIds` the stale documents. A marker for the whole section (no document list) asks for every
 * required type of the facility (`documentIds` empty); one for documents chosen in the group change (any type) asks for
 * each of them that still exists while no document of its type was uploaded since the marker's day and after the
 * document itself was (its upload time when the marker was set; refilling it counts as a newer upload). Empty `typeIds`
 * means nothing is left to upload, so the marker is no longer of any use.
 */
export function staleDocumentReview(
  db: Db, facilityId: number, rows: MarkedRow[],
): Map<number, { typeIds: number[]; documentIds: number[] }> {
  const result = new Map<number, { typeIds: number[]; documentIds: number[] }>()
  const marked = rows.filter(row => row.documentsReviewSince !== null)
  const whole = marked.filter(row => row.documentsReviewIds === null)
  const chosen = marked.filter(row => row.documentsReviewIds !== null)
  if (whole.length > 0) {
    const required = listDocumentTypes(db, facilityId).filter(type => type.required).map(type => type.id)
    for (const [childId, typeIds] of staleTypes(db, markedSince(whole, row => row.documentsReviewSince), required)) {
      result.set(childId, { typeIds, documentIds: [] })
    }
  }
  if (chosen.length > 0) {
    const documents = db.select({ id: childDocuments.id, childId: childDocuments.childId, typeId: childDocuments.documentTypeId, uploadedAt: childDocuments.uploadedAt })
      .from(childDocuments).where(inArray(childDocuments.childId, chosen.map(row => row.id))).all()
    for (const row of chosen) {
      const day = row.documentsReviewSince!
      const own = documents.filter(doc => doc.childId === row.id)
      // In the order of the list (the order of the dialog); a document of another child never counts. Settled by an
      // upload of its type on or after the marker's day that is newer than the document was when the marker was set.
      const stale = reviewEntriesOf(row)!.flatMap((entry) => {
        const doc = own.find(item => item.id === entry.id)
        if (!doc) return []
        const settled = own.some(other => other.typeId === doc.typeId && other.uploadedAt.slice(0, 10) >= day
          && (entry.uploadedAt === null || other.uploadedAt > entry.uploadedAt))
        return settled ? [] : [doc]
      })
      result.set(row.id, { typeIds: [...new Set(stale.map(doc => doc.typeId))], documentIds: stale.map(doc => doc.id) })
    }
  }
  return result
}

/** Per child with a documents marker (others are not in the result) the stale document types (`staleDocumentReview`). */
export function staleDocumentTypes(db: Db, facilityId: number, rows: MarkedRow[]): Map<number, number[]> {
  return new Map([...staleDocumentReview(db, facilityId, rows)].map(([childId, stale]) => [childId, stale.typeIds]))
}

/** The id of the facility's care contract type (at most one), as a list for the stale rule. */
function careContractTypes(db: Db, facilityId: number): number[] {
  return listDocumentTypes(db, facilityId).filter(type => type.careContract).map(type => type.id)
}

/**
 * The "contract" marker (the further care contract after a change into a group for school children): per child with
 * the marker (others are not in the result) the facility's care contract type if it is stale, else nothing. A facility
 * without such a type has nothing that could be stale; the marker then stays until it is confirmed.
 */
export function staleContractTypes(
  db: Db, facilityId: number, rows: Pick<ChildRow, 'id' | 'contractReviewSince'>[],
): Map<number, number[]> {
  const since = markedSince(rows, row => row.contractReviewSince)
  if (since.size === 0) return new Map()
  return staleTypes(db, since, careContractTypes(db, facilityId))
}

/**
 * Clears the child's stored markers that documents have settled: the documents marker when nothing is stale any more
 * (no required type, or none of the chosen documents), the contract marker when a care contract was uploaded since
 * its day.
 */
export function settleDocumentReview(db: Db, childId: number): void {
  const child = db.select().from(children).where(eq(children.id, childId)).get()
  if (!child) return
  if (child.documentsReviewSince !== null && staleDocumentTypes(db, child.facilityId, [child]).get(child.id)!.length === 0) {
    db.update(children).set(clearedReviews('documents')).where(eq(children.id, childId)).run()
  }
  if (child.contractReviewSince !== null && careContractTypes(db, child.facilityId).length > 0
    && staleContractTypes(db, child.facilityId, [child]).get(child.id)!.length === 0) {
    db.update(children).set(clearedReviews('contract')).where(eq(children.id, childId)).run()
  }
}
