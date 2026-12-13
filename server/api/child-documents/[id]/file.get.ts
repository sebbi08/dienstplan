import { documentDownload, documentResponseHeaders } from '../../../lib/documentHttp'
import { fileQuery, idParams } from '../../../schemas'
import { readDocumentFile } from '../../../services/childDocuments'
import { childSubject, logAccess } from '../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const query = await getValidatedQuery(event, fileQuery.parse)
  // Decided before the file is read: at the tablet only the in-app viewer gets it, never as a download.
  const download = documentDownload(viewer, query.download === '1', getHeader(event, 'sec-fetch-dest'))
  const db = useDb()
  const file = readDocumentFile(db, viewer, viewer.facilityId, id)
  // The kind of document and „vertraulich“, never its title.
  const detail = [file.typeName, file.confidential ? 'vertraulich' : '', download ? 'heruntergeladen' : ''].filter(Boolean).join(', ')
  logAccess(db, viewer, { action: 'child.document', subject: childSubject(db, file.childId), objectId: id, detail, always: download })
  setResponseHeaders(event, documentResponseHeaders(file, download))
  return file.data
})
