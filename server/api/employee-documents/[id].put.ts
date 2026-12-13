import { employeeDocumentSchema, idParams } from '../../schemas'
import { updateEmployeeDocument } from '../../services/employeeDocuments'
import { logAccess, ownerSubject } from '../../services/accessLog'

/** Folder, title, date and note; moving needs the keys of both folders (service). */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'employeeDocument', id)
  updateEmployeeDocument(db, actor, actor.facilityId, id, await readValidatedBody(event, employeeDocumentSchema.parse))
  logAccess(db, actor, { action: 'employee.change', subject: subject, detail: 'Dokument geändert', objectId: id })
  return { ok: true }
})
