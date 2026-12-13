import { contactOrderSchema, idParams } from '../../../../schemas'
import { reorderEmergencyContacts } from '../../../../services/emergencyContacts'
import { employeeSubject, logAccess } from '../../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, contactOrderSchema.parse)
  const db = useDb()
  reorderEmergencyContacts(db, admin, admin.facilityId, id, body.ids)
  logAccess(db, admin, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Notfallkontakte: Reihenfolge' })
  return { ok: true }
})
