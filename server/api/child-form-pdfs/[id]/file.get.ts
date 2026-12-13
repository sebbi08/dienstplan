import { documentDownload, documentResponseHeaders } from '../../../lib/documentHttp'
import { fileQuery, idParams } from '../../../schemas'
import { readChildFormPdfFile } from '../../../services/childFormPdfs'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** The file of a PDF observation for whoever reads the child's Bögen; at the tablet only for the in-app viewer. */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const query = await getValidatedQuery(event, fileQuery.parse)
  // Decided before the file is read: at the tablet only the in-app viewer gets it, never as a download.
  const download = documentDownload(viewer, query.download === '1', getHeader(event, 'sec-fetch-dest'))
  const db = useDb()
  const file = readChildFormPdfFile(db, viewer, id)
  logAccess(db, viewer, { action: 'child.formPdf', subject: ownerSubject(db, 'childFormPdf', id), objectId: id, detail: download ? 'heruntergeladen' : '', always: download })
  setResponseHeaders(event, documentResponseHeaders(file, download))
  return file.data
})
