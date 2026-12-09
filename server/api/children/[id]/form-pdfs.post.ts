import { assertUploadLength, parseUploadParts, readUploadParts } from '../../../lib/documentHttp'
import { childFormPdfFields, idParams } from '../../../schemas'
import { createChildFormPdf } from '../../../services/childFormPdfs'

/**
 * „Bogen anlegen“ → „PDF-Vorlage“ (and „PDF ausfüllen“ at a parent meeting): the filled PDF template is stored as an
 * observation of the child. The service lets whoever may start a Bogen, from the templates the person sees in the
 * template list.
 */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  // Reject before the body is read into memory.
  assertUploadLength(getRequestHeader(event, 'content-length'))
  const { file, fields } = parseUploadParts(await readUploadParts(event), childFormPdfFields)
  return { id: createChildFormPdf(useDb(), viewer, id, fields, file) }
})
