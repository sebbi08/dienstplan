import type { CareFeeBulkPrintedDto } from '../../../../shared/types/api'
import { printBulkLetter } from '../../../lib/careFeeLetterPrint'
import { careFeeBulkPrintSchema } from '../../../schemas'

/**
 * „Bescheinigungen drucken“ for one child (the page sends one after the other, so it can show its progress and a failing
 * child stops no other): the letter already printed, unchanged, or a new one computed here (printBulkLetter).
 */
export default defineServiceHandler(async (event): Promise<CareFeeBulkPrintedDto> => {
  const viewer = await requireChildPermission(event, 'children.manage', { office: true })
  const input = await readValidatedBody(event, careFeeBulkPrintSchema.parse)
  return await printBulkLetter({ db: useDb(), viewer, cookie: getRequestHeader(event, 'cookie') }, input)
})
