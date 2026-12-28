import type { CareFeeLetterCreatedDto } from '../../../../shared/types/api'
import { careFeeLetterSchema, idParams } from '../../../schemas'
import { careFeeLetterLogDetail, careFeeLetterPath, createCareFeeLetter, storeCareFeeLetterPdf } from '../../../services/careFees'
import { childSubject, logAccess } from '../../../services/accessLog'

/**
 * „Drucken / PDF“ of the „Betreuungskosten-Bescheinigung“: stores the letter as printed (replacing the year's earlier
 * one with `replace`, else 409 care_fee_letter_exists), renders its print page as the signed-in person (the same rights)
 * and files the PDF in the child's documents. Should the PDF fail (no Chromium), the letter still prints from its page
 * and `documentId` is null. Logged in the Zugriffsprotokoll like the other printouts – merged with the openings of its
 * print page right after (the server's PDF copy, the new tab), so one print writes one entry.
 */
export default defineServiceHandler(async (event): Promise<CareFeeLetterCreatedDto> => {
  const viewer = await requireChildPermission(event, 'children.manage', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, careFeeLetterSchema.parse)
  const db = useDb()
  const letterId = createCareFeeLetter(db, viewer, id, input)
  logAccess(db, viewer, { action: 'child.print', subject: childSubject(db, id), objectId: letterId, detail: careFeeLetterLogDetail(input.year), merge: true })
  let documentId: number | null = null
  try {
    const pdf = await renderPdf(careFeeLetterPath(letterId), getRequestHeader(event, 'cookie'))
    documentId = storeCareFeeLetterPdf(db, viewer, letterId, pdf)
  }
  catch (error) {
    console.error('Betreuungskosten: no PDF copy:', error instanceof Error ? error.message : error)
  }
  return { id: letterId, documentId }
})
