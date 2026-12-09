import { checkpointWal } from '../../../db/client'
import { assertUploadLength, parseUploadParts, readUploadParts } from '../../../lib/documentHttp'
import { childFormPdfReplaceFields, idParams } from '../../../schemas'
import { replaceChildFormPdfFile } from '../../../services/childFormPdfs'

/**
 * „Bearbeiten“ of a PDF observation: the PDF filled further replaces the stored one (whoever edits the child's Bögen or
 * is unlocked for this PDF), unless someone saved in between (409 form_changed).
 */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  // Reject before the body is read into memory.
  assertUploadLength(getRequestHeader(event, 'content-length'))
  const { file, fields } = parseUploadParts(await readUploadParts(event), childFormPdfReplaceFields)
  replaceChildFormPdfFile(useDb(), viewer, id, file, fields.expectedUpdatedAt)
  // The replaced file must not linger in the write-ahead log either.
  checkpointWal(useSqlite())
  return { ok: true }
})
