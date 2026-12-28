import type { CareFeeLetterCreatedDto } from '../../../../shared/types/api'
import { careFeeLetterSchema, idParams } from '../../../schemas'
import { careFeeLetterPath, createCareFeeLetter, storeCareFeeLetterPdf } from '../../../services/careFees'
import { childSubject, logAccess } from '../../../services/accessLog'

/**
 * „Drucken / PDF“ of the „Betreuungskosten-Bescheinigung“: stores the letter as printed, renders its print page as the
 * signed-in person (the same rights) and files the PDF in the child's documents. Should the PDF fail (no Chromium), the
 * letter still prints from its page and `documentId` is null. Logged in the Zugriffsprotokoll like the other printouts.
 */
export default defineServiceHandler(async (event): Promise<CareFeeLetterCreatedDto> => {
  const viewer = await requireChildPermission(event, 'children.manage', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, careFeeLetterSchema.parse)
  const db = useDb()
  const letterId = createCareFeeLetter(db, viewer, id, input)
  let documentId: number | null = null
  try {
    const pdf = await renderPdf(careFeeLetterPath(letterId), getRequestHeader(event, 'cookie'))
    documentId = storeCareFeeLetterPdf(db, viewer, letterId, pdf)
  }
  catch (error) {
    console.error('Betreuungskosten: no PDF copy:', error instanceof Error ? error.message : error)
  }
  logAccess(db, viewer, { action: 'child.print', subject: childSubject(db, id), detail: `Betreuungskosten-Bescheinigung ${input.year}` })
  return { id: letterId, documentId }
})
