import { bemStepSchema, idParams } from '../../schemas'
import { updateBemStep } from '../../services/bem'
import { bemStepSubject, logAccess } from '../../services/accessLog'

/** Changes a step of a running BEM (its kind stays). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  updateBemStep(db, scope, id, await readValidatedBody(event, bemStepSchema.parse))
  logAccess(db, admin, { action: 'employee.change', subject: bemStepSubject(db, id), detail: 'Abwesenheit/Gesundheit: Schritt', objectId: id })
  return { ok: true }
})
