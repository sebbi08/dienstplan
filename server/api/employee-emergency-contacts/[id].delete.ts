import { idParams } from '../../schemas'
import { deleteEmergencyContact } from '../../services/emergencyContacts'
import { logAccess, ownerSubject } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'employeeEmergencyContact', id)
  deleteEmergencyContact(db, admin, admin.facilityId, id)
  logAccess(db, admin, { action: 'employee.change', subject: subject, detail: 'Notfallkontakt gelöscht', objectId: id, always: true })
  return { ok: true }
})
