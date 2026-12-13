import { idParams } from '../../../schemas'
import { clearCriminalRecordNote } from '../../../services/requirements'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** „Notiz löschen“ of an entry of the Pflichttermin „Erweitertes Führungszeugnis“ (§ 72a Abs. 5 SGB VIII; the day stays). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  clearCriminalRecordNote(db, admin.facilityId, id)
  logAccess(db, admin, { action: 'employee.change', subject: ownerSubject(db, 'employeeRequirement', id), detail: 'Pflichttermin: Notiz gelöscht', objectId: id, always: true })
  return { ok: true }
})
