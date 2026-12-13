import { assertUploadLength, parseUploadParts, readUploadParts } from '../../../../lib/documentHttp'
import { requiredDocumentParams, requiredDocumentUploadFields } from '../../../../schemas'
import { uploadRequiredDocument } from '../../../../services/requiredDocuments'
import { employeeSubject, logAccess } from '../../../../services/accessLog'

/** „Hochladen“ of a Pflichtdokument: into the type's folder (its key, the file checks), linked to the type. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, typeId } = await getValidatedRouterParams(event, requiredDocumentParams.parse)
  // Reject before the body is read into memory.
  assertUploadLength(getRequestHeader(event, 'content-length'))
  const { file, fields } = parseUploadParts(await readUploadParts(event), requiredDocumentUploadFields)
  const db = useDb()
  const created = uploadRequiredDocument(db, actor, actor.facilityId, id, typeId, fields, file)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Dokument hochgeladen (Pflichtdokumente)', objectId: created })
  return { id: created }
})
