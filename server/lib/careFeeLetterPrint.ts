import type { CareFeeBulkPrintedDto, CareFeeLetterCreatedDto } from '../../shared/types/api'
import { checkpointWal, type Db } from '../db/client'
import { childSubject, logAccess } from '../services/accessLog'
import {
  careFeeLetterExists, careFeeLetterLogDetail, careFeeLetterPath, createComputedCareFeeLetter, discardCareFeeLetter, existingCareFeeLetter,
  replaceEarlierLetters, storeCareFeeLetterPdf,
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

/** The PDF of the letter's print page; null (logged) when there is none, PDF_TOO_LONG is passed on with `onePage`. */
async function letterPdf(context: LetterPrintContext, letterId: number, onePage: boolean): Promise<Buffer | null> {
  try {
    return await asServerRendering(letterId, () => renderPdf(careFeeLetterPath(letterId), context.cookie, { onePage }))
  }
  catch (error) {
    if (onePage && error instanceof Error && error.message === PDF_TOO_LONG) throw error
    console.error('Betreuungskosten: no PDF copy:', error instanceof Error ? error.message : error)
    return null
  }
}

/** Files the copy in the child's documents; null when there is none or it could not be stored. */
function fileCopy({ db, viewer }: LetterPrintContext, letterId: number, pdf: Buffer | null): number | null {
  if (!pdf) return null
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
 * goes again (400 care_fee_letter_too_long) and an earlier one of the year stays; else the earlier one goes now. Logged in
 * the Zugriffsprotokoll as a print, a replaced letter as deleted. Call it `inTurn`.
 */
export async function printNewLetter(
  context: LetterPrintContext, childId: number, year: number, create: () => number,
): Promise<CareFeeLetterCreatedDto> {
  const { db, viewer } = context
  const letterId = create()
  let pdf: Buffer | null
  try {
    pdf = await letterPdf(context, letterId, true)
  }
  catch {
    discardCareFeeLetter(db, letterId)
    checkpointWal(useSqlite())
    throw new ServiceError(400, 'care_fee_letter_too_long')
  }
  // Somebody else deleted this letter (or the child) while it was rendered.
  if (!careFeeLetterExists(db, letterId)) throw new ServiceError(409, 'care_fee_letter_replaced')
  // Only now: the new letter was not refused as too long (without Chromium nobody measured it but the dialog), so the
  // earlier one of the year goes.
  const replaced = replaceEarlierLetters(db, letterId)
  const subject = childSubject(db, childId)
  for (const old of replaced) {
    logAccess(db, viewer, { action: 'child.change', subject, objectId: old, detail: `Betreuungskosten-Bescheinigung ${year} ersetzt`, always: true })
  }
  // The replaced PDF copy is gone from the database file too (as with any deleted document).
  if (replaced.length) checkpointWal(useSqlite())
  logAccess(db, viewer, { action: 'child.print', subject, objectId: letterId, detail: careFeeLetterLogDetail(year), merge: true })
  return { id: letterId, documentId: fileCopy(context, letterId, pdf) }
}

/**
 * One child of „Bescheinigungen drucken“: a letter of the year already printed stays exactly as it is (only a missing PDF
 * copy is made); without one, or when it is the one to replace (`replaceLetterId`), the server computes a new one. The
 * same request again therefore makes nothing twice: the letter it replaced is gone, the new one is found and kept.
 */
export function printBulkLetter(
  context: LetterPrintContext, input: { childId: number; year: number; letterDate: string; replaceLetterId?: number | null },
): Promise<CareFeeBulkPrintedDto> {
  const { db, viewer } = context
  const { childId, year, letterDate } = input
  return inTurn(async () => {
    const existing = existingCareFeeLetter(db, viewer, childId, year)
    if (existing && existing.id !== input.replaceLetterId) {
      const documentId = existing.documentId ?? (existing.mayChange ? fileCopy(context, existing.id, await letterPdf(context, existing.id, false)) : null)
      return { id: existing.id, documentId, created: false }
    }
    const made = await printNewLetter(context, childId, year, () => createComputedCareFeeLetter(db, viewer, childId, { year, letterDate, replace: existing !== null }))
    return { ...made, created: true }
  })
}
