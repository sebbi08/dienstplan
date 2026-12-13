import { FOLDER_LOG_LABELS } from '../../../shared/domain/accessLog'
import { documentResponseHeaders } from '../../lib/documentHttp'
import { fileQuery, idParams } from '../../schemas'
import { readEmployeeDocumentFile } from '../../services/employeeDocuments'
import { employeeSubject, logAccess } from '../../services/accessLog'

/** The file of a personnel file document: shown in the browser (inline), saved with `?download=1`. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const query = await getValidatedQuery(event, fileQuery.parse)
  const db = useDb()
  const file = readEmployeeDocumentFile(db, actor, actor.facilityId, id)
  const detail = [FOLDER_LOG_LABELS[file.folder], query.download === '1' ? 'heruntergeladen' : ''].filter(Boolean).join(', ')
  logAccess(db, actor, { action: 'employee.document', subject: employeeSubject(db, file.employeeId), objectId: id, detail, always: query.download === '1' })
  setResponseHeaders(event, documentResponseHeaders(file, query.download === '1'))
  return file.data
})
