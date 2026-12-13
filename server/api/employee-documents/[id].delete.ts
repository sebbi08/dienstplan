import { checkpointWal } from '../../db/client'
import { idParams } from '../../schemas'
import { deleteEmployeeDocument } from '../../services/employeeDocuments'
import { logAccess, ownerSubject } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'employeeDocument', id)
  deleteEmployeeDocument(db, actor, actor.facilityId, id)
  logAccess(db, actor, { action: 'employee.change', subject: subject, detail: 'Dokument gelöscht', objectId: id, always: true })
  // The bytes leave the WAL file at once, as with the child documents.
  checkpointWal(useSqlite())
  return { ok: true }
})
