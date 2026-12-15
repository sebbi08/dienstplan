import { documentDownload, documentResponseHeaders } from '../../../lib/documentHttp'
import { formPdfFileQuery, idParams } from '../../../schemas'
import { readChildFormPdfFile } from '../../../services/childFormPdfs'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/**
 * The file of a PDF observation for whoever reads the child's Bögen; at the tablet only for the in-app viewer and the
 * print page (`print=1`, also at the unlocked tablet: a print, written every time).
 */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const query = await getValidatedQuery(event, formPdfFileQuery.parse)
  // Decided before the file is read: at the tablet only the in-app viewer gets it, never as a download.
  const download = documentDownload(viewer, query.download === '1', getHeader(event, 'sec-fetch-dest'))
  const db = useDb()
  const file = readChildFormPdfFile(db, viewer, id)
  const subject = ownerSubject(db, 'childFormPdf', id)
  if (query.print === '1') logAccess(db, viewer, { action: 'child.print', subject, objectId: id, detail: 'PDF-Beobachtung', always: true })
  else logAccess(db, viewer, { action: 'child.formPdf', subject, objectId: id, detail: download ? 'heruntergeladen' : '', always: download })
  setResponseHeaders(event, documentResponseHeaders(file, download))
  return file.data
})
