import { emergencyContactSchema, idParams } from '../../schemas'
import { updateEmergencyContact } from '../../services/emergencyContacts'
import { logAccess, ownerSubject } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'employeeEmergencyContact', id)
  updateEmergencyContact(db, admin, admin.facilityId, id, await readValidatedBody(event, emergencyContactSchema.parse))
  logAccess(db, admin, { action: 'employee.change', subject: subject, detail: 'Notfallkontakt', objectId: id })
  return { ok: true }
})
