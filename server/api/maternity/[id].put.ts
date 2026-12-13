import { todayIso } from '../../../shared/domain/dates'
import { idParams, maternityCaseSchema } from '../../schemas'
import { updateMaternityCase } from '../../services/maternity'
import { logAccess, ownerSubject } from '../../services/accessLog'

/** Saves a Mutterschutz case; a booked period that changed is booked again in the plan (with plan.edit). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, maternityCaseSchema.parse)
  const db = useDb()
  const result = updateMaternityCase(db, admin, scope, id, input, todayIso())
  logAccess(db, admin, { action: 'employee.change', subject: ownerSubject(db, 'maternityCase', id), detail: 'Abwesenheit/Gesundheit', objectId: id })
  return result
})
