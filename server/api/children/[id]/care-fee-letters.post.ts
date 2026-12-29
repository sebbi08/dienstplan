import type { CareFeeLetterCreatedDto } from '../../../../shared/types/api'
import { inTurn, printNewLetter } from '../../../lib/careFeeLetterPrint'
import { careFeeLetterSchema, idParams } from '../../../schemas'
import { createCareFeeLetter } from '../../../services/careFees'

/**
 * „Drucken / PDF“ of the „Betreuungskosten-Bescheinigung“: stores the letter as printed (replacing the year's earlier
 * one with `replace`, else 409 care_fee_letter_exists), renders its print page as the signed-in person (the same rights)
 * and files the PDF in the child's documents. A letter whose text does not fit on the one page is refused (400
 * care_fee_letter_too_long): nothing is stored and an earlier letter of the year stays. Should the PDF fail, the first
 * letter of a year still prints from its page and `documentId` is null; one that would replace another is refused (503
 * care_fee_letter_pdf_failed) and the earlier one stays – unless there is no Chromium at all. Logged in the Zugriffsprotokoll like the
 * other printouts, once the letter is made (the server's own opening of the page for the PDF is not logged) – merged with
 * the opening in the new tab right after, so one print writes one entry; a replaced letter (and its PDF copy) is logged
 * as deleted, like „Löschen“.
 */
export default defineServiceHandler(async (event): Promise<CareFeeLetterCreatedDto> => {
  const viewer = await requireChildPermission(event, 'children.manage', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, careFeeLetterSchema.parse)
  const db = useDb()
  return await inTurn(() => printNewLetter(
    { db, viewer, cookie: getRequestHeader(event, 'cookie') }, id, input.year, () => createCareFeeLetter(db, viewer, id, input),
  ))
})
