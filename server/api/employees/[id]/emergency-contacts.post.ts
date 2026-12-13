import { emergencyContactSchema, idParams } from '../../../schemas'
import { addEmergencyContact } from '../../../services/emergencyContacts'
import { employeeSubject, logAccess } from '../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, emergencyContactSchema.parse)
  const db = useDb()
  const created = addEmergencyContact(db, admin, admin.facilityId, id, body)
  logAccess(db, admin, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Notfallkontakt angelegt', objectId: created })
  return { id: created }
})
