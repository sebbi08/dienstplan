import { assertUploadLength, parseUploadParts, readUploadParts } from '../../../lib/documentHttp'
import { childFormPdfFields, idParams } from '../../../schemas'
import { createChildFormPdf } from '../../../services/childFormPdfs'
import { childSubject, logAccess } from '../../../services/accessLog'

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
  const db = useDb()
  const created = createChildFormPdf(db, viewer, id, fields, file)
  logAccess(db, viewer, { action: 'child.change', subject: childSubject(db, id), detail: 'PDF-Bogen angelegt', objectId: created })
  return { id: created }
})
