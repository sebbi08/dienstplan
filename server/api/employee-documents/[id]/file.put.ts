import { checkpointWal } from '../../../db/client'
import { assertUploadLength, parseUploadParts, readUploadParts } from '../../../lib/documentHttp'
import { idParams, noFields } from '../../../schemas'
import { replaceEmployeeDocumentFile } from '../../../services/employeeDocuments'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** „Bearbeiten“ of a PDF: the filled copy replaces the document's PDF; the service checks the folder's key (403). */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  // Reject before the body is read into memory.
  assertUploadLength(getRequestHeader(event, 'content-length'))
  const { file } = parseUploadParts(await readUploadParts(event), noFields)
  const db = useDb()
  const subject = ownerSubject(db, 'employeeDocument', id)
  replaceEmployeeDocumentFile(db, actor, actor.facilityId, id, file)
  logAccess(db, actor, { action: 'employee.change', subject: subject, detail: 'Dokument bearbeitet', objectId: id })
  // The replaced file must not linger in the write-ahead log either.
  checkpointWal(useSqlite())
  return { ok: true }
})
