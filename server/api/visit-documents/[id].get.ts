import { documentResponseHeaders } from '../../lib/documentHttp'
import { fileQuery, idParams } from '../../schemas'
import { readVisitDocumentFile } from '../../services/visits'
import { logAccess, visitDocumentSubject } from '../../services/accessLog'

/** The file of a visit's document (an info visit's needs visits.manage, checked by the service); `?download=1` saves it. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'visits.applicants.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const query = await getValidatedQuery(event, fileQuery.parse)
  const db = useDb()
  const file = readVisitDocumentFile(db, actor, id)
  // Only the documents of an application (an info visit's are no record of a person here).
  const download = query.download === '1'
  logAccess(db, actor, { action: 'applicant.document', subject: visitDocumentSubject(db, id), objectId: id, detail: download ? 'heruntergeladen' : '', always: download })
  setResponseHeaders(event, documentResponseHeaders(file, query.download === '1'))
  return file.data
})
