import { requiredDocumentParams } from '../../../../schemas'
import { deleteInspection } from '../../../../services/requiredDocuments'
import { employeeSubject, logAccess } from '../../../../services/accessLog'

/** Removes the recorded inspection of a Pflichtdokument „nur Einsicht vermerken“ (a correction). */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, typeId } = await getValidatedRouterParams(event, requiredDocumentParams.parse)
  const db = useDb()
  deleteInspection(db, actor, actor.facilityId, id, typeId)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Einsicht in Pflichtdokument gelöscht', objectId: typeId, always: true })
  return { ok: true }
})
