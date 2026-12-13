import { FOLDER_LOG_LABELS } from '../../../../shared/domain/accessLog'
import { assertUploadLength, parseUploadParts, readUploadParts } from '../../../lib/documentHttp'
import { employeeDocumentUploadSchema, idParams } from '../../../schemas'
import { uploadEmployeeDocument } from '../../../services/employeeDocuments'
import { uploadRequiredDocument } from '../../../services/requiredDocuments'
import { employeeSubject, logAccess } from '../../../services/accessLog'

/**
 * Upload into a folder of the personnel file; the service checks the folder's key (403) and the file (400/413). With
 * a Pflichtdokument („Ausfüllen“ in its box) the copy is linked to it in the same request (its folder must be the type's).
 */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  // Reject before the body is read into memory.
  assertUploadLength(getRequestHeader(event, 'content-length'))
  const { file, fields } = parseUploadParts(await readUploadParts(event), employeeDocumentUploadSchema)
  const { requiredTypeId, ...meta } = fields
  const db = useDb()
  const created = requiredTypeId === null
    ? uploadEmployeeDocument(db, actor, actor.facilityId, id, meta, file)
    : uploadRequiredDocument(db, actor, actor.facilityId, id, requiredTypeId, meta, file)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), objectId: created, detail: `Dokument hochgeladen (${FOLDER_LOG_LABELS[meta.folder]})` })
  return { id: created }
})
