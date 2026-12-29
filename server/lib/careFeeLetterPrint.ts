import type { CareFeeBulkPrintedDto, CareFeeLetterCreatedDto } from '../../shared/types/api'
import { checkpointWal, type Db } from '../db/client'
import { childSubject, logAccess } from '../services/accessLog'
import {
  careFeeLetterExists, careFeeLetterLogDetail, careFeeLetterPath, createComputedCareFeeLetter, discardCareFeeLetter, existingCareFeeLetter,
  replaceEarlierLetters, replacesEarlierLetter, storeCareFeeLetterPdf,
} from '../services/careFees'
import type { ChildViewer } from './childViewer'
import { ServiceError } from './errors'
import { asServerRendering } from './letterRendering'

/**
 * Printing a „Betreuungskosten-Bescheinigung“, for the letter's dialog and for „Bescheinigungen drucken“ (many children,
 * one request per child). One letter at a time in the whole app (`inTurn`): Chromium renders one page after the other
 * however many people print, other requests are served in between, and whoever prints the same child and year at the same
 * time is served after the first – so there is never a second letter of the year.
 */
let last: Promise<unknown> = Promise.resolve()
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = last.then(work)
  last = run.catch(() => undefined)
  return run
}

export interface LetterPrintContext {
  db: Db
  viewer: ChildViewer
  /** The person's cookies: the server opens the print page as this person. */
  cookie: string | undefined
}

/**
 * The PDF of the letter's print page; null (logged) when it failed, 'no_browser' when this installation has no Chromium
 * at all. PDF_TOO_LONG is passed on with `onePage`.
 */
async function letterPdf(context: LetterPrintContext, letterId: number, onePage: boolean): Promise<Buffer | 'no_browser' | null> {
  try {
    return await asServerRendering(letterId, context.cookie, cookie => renderPdf(careFeeLetterPath(letterId), cookie, { onePage }))
  }
  catch (error) {
    if (onePage && error instanceof Error && error.message === PDF_TOO_LONG) throw error
    console.error('Betreuungskosten: no PDF copy:', error instanceof Error ? error.message : error)
    return error instanceof Error && error.message === PDF_NO_BROWSER ? 'no_browser' : null
  }
}

/** Files the copy in the child's documents; null when there is none or it could not be stored. */
function fileCopy({ db, viewer }: LetterPrintContext, letterId: number, pdf: Buffer | 'no_browser' | null): number | null {
  if (!pdf || pdf === 'no_browser') return null
  try {
    return storeCareFeeLetterPdf(db, viewer, letterId, pdf)
  }
  catch (error) {
    console.error('Betreuungskosten: PDF copy not stored:', error instanceof Error ? error.message : error)
    return null
  }
}

/**
 * Stores the letter (`create` returns its id), renders it and files the PDF copy. A letter that does not fit on its page
 * goes again (400 care_fee_letter_too_long) and an earlier one of the year stays. The earlier one goes only once the new
 * PDF copy is filed: should the PDF fail, the new letter goes again instead (503 care_fee_letter_pdf_failed). Only an
 * installation without any Chromium replaces without a PDF, or it never could. The first letter of a year stays without a
 * copy (`documentId` null). Logged in the Zugriffsprotokoll as a print, a replaced letter as deleted. Call it `inTurn`.
 */
export async function printNewLetter(
  context: LetterPrintContext, childId: number, year: number, create: () => number,
): Promise<CareFeeLetterCreatedDto> {
  const { db, viewer } = context
  const letterId = create()
  const discard = () => {
    discardCareFeeLetter(db, letterId)
    checkpointWal(useSqlite())
  }
  let pdf: Buffer | 'no_browser' | null
  try {
    pdf = await letterPdf(context, letterId, true)
  }
  catch {
    discard()
    throw new ServiceError(400, 'care_fee_letter_too_long')
  }
  // Somebody else deleted this letter (or the child) while it was rendered.
  if (!careFeeLetterExists(db, letterId)) throw new ServiceError(409, 'care_fee_letter_replaced')
  const documentId = fileCopy(context, letterId, pdf)
  if (documentId === null && pdf !== 'no_browser' && replacesEarlierLetter(db, letterId)) {
    discard()
    throw new ServiceError(503, 'care_fee_letter_pdf_failed')
  }
  // Only now: the new letter has its PDF, so the earlier one of the year goes.
  const replaced = replaceEarlierLetters(db, letterId)
  const subject = childSubject(db, childId)
  for (const old of replaced) {
    logAccess(db, viewer, { action: 'child.change', subject, objectId: old, detail: `Betreuungskosten-Bescheinigung ${year} ersetzt`, always: true })
  }
  // The replaced PDF copy is gone from the database file too (as with any deleted document).
  if (replaced.length) checkpointWal(useSqlite())
  logAccess(db, viewer, { action: 'child.print', subject, objectId: letterId, detail: careFeeLetterLogDetail(year), merge: true })
  return { id: letterId, documentId }
}

/**
 * One child of „Bescheinigungen drucken“: a letter of the year already printed stays exactly as it is (only a missing PDF
 * copy is made); without one, or when it is the one to replace (`replaceLetterId`), the server computes a new one. A
 * letter to replace that is no longer the child's current one – replaced by hand or deleted since the tick – is refused
 * (409 care_fee_letter_changed), so nobody loses a letter they did not mean. Nothing is made twice by the same request
 * again: without `replaceLetterId` the letter made is found and kept, with it the old id is refused.
 */
export function printBulkLetter(
  context: LetterPrintContext, input: { childId: number; year: number; letterDate: string; replaceLetterId?: number | null },
): Promise<CareFeeBulkPrintedDto> {
  const { db, viewer } = context
  const { childId, year, letterDate } = input
  return inTurn(async () => {
    const existing = existingCareFeeLetter(db, viewer, childId, year)
    const replaceId = input.replaceLetterId ?? null
    if (replaceId !== null && existing?.id !== replaceId) throw new ServiceError(409, 'care_fee_letter_changed')
    if (existing && replaceId === null) {
      const documentId = existing.documentId ?? (existing.mayChange ? fileCopy(context, existing.id, await letterPdf(context, existing.id, false)) : null)
      return { id: existing.id, documentId, created: false }
    }
    const made = await printNewLetter(context, childId, year, () => createComputedCareFeeLetter(db, viewer, childId, { year, letterDate, replace: existing !== null }))
    return { ...made, created: true }
  })
}
