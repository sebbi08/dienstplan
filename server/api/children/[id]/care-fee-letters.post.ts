import type { CareFeeLetterCreatedDto } from '../../../../shared/types/api'
import { checkpointWal } from '../../../db/client'
import { ServiceError } from '../../../lib/errors'
import { careFeeLetterSchema, idParams } from '../../../schemas'
import {
  careFeeLetterLogDetail, careFeeLetterPath, createCareFeeLetter, discardCareFeeLetter, replaceEarlierLetters, storeCareFeeLetterPdf,
} from '../../../services/careFees'
import { childSubject, logAccess } from '../../../services/accessLog'

/**
 * „Drucken / PDF“ of the „Betreuungskosten-Bescheinigung“: stores the letter as printed (replacing the year's earlier
 * one with `replace`, else 409 care_fee_letter_exists), renders its print page as the signed-in person (the same rights)
 * and files the PDF in the child's documents. A letter whose text does not fit on the one page is refused (400
 * care_fee_letter_too_long): nothing is stored and an earlier letter of the year stays. Should the PDF fail (no
 * Chromium), the letter still prints from its page and `documentId` is null. Logged in the Zugriffsprotokoll like the
 * other printouts – merged with the openings of its print page right after (the server's PDF copy, the new tab), so one
 * print writes one entry; a replaced letter (and its PDF copy) is logged as deleted, like „Löschen“.
 */
export default defineServiceHandler(async (event): Promise<CareFeeLetterCreatedDto> => {
  const viewer = await requireChildPermission(event, 'children.manage', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, careFeeLetterSchema.parse)
  const db = useDb()
  const letterId = createCareFeeLetter(db, viewer, id, input)
  let pdf: Buffer | null = null
  try {
    pdf = await renderPdf(careFeeLetterPath(letterId), getRequestHeader(event, 'cookie'), { onePage: true })
  }
  catch (error) {
    if (error instanceof Error && error.message === PDF_TOO_LONG) {
      discardCareFeeLetter(db, letterId)
      checkpointWal(useSqlite())
      throw new ServiceError(400, 'care_fee_letter_too_long')
    }
    console.error('Betreuungskosten: no PDF copy:', error instanceof Error ? error.message : error)
  }
  // Only now that the new letter fits: the earlier one of the year goes.
  const replaced = replaceEarlierLetters(db, letterId)
  const subject = childSubject(db, id)
  for (const old of replaced) {
    logAccess(db, viewer, { action: 'child.change', subject, objectId: old, detail: `Betreuungskosten-Bescheinigung ${input.year} ersetzt`, always: true })
  }
  // The replaced PDF copy is gone from the database file too (as with any deleted document).
  if (replaced.length) checkpointWal(useSqlite())
  logAccess(db, viewer, { action: 'child.print', subject, objectId: letterId, detail: careFeeLetterLogDetail(input.year), merge: true })
  let documentId: number | null = null
  try {
    if (pdf) documentId = storeCareFeeLetterPdf(db, viewer, letterId, pdf)
  }
  catch (error) {
    console.error('Betreuungskosten: PDF copy not stored:', error instanceof Error ? error.message : error)
  }
  return { id: letterId, documentId }
})
