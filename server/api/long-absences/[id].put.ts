import { idParams, longAbsenceSchema } from '../../schemas'
import { updateLongAbsence } from '../../services/longAbsence'
import { logAccess, ownerSubject } from '../../services/accessLog'

/** Changes a long absence (e.g. ends it); answers the duties still planned in the period. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, longAbsenceSchema.parse)
  const db = useDb()
  const result = updateLongAbsence(db, scope, id, input)
  logAccess(db, admin, { action: 'employee.change', subject: ownerSubject(db, 'longAbsence', id), detail: 'Abwesenheit/Gesundheit', objectId: id })
  return result
})
