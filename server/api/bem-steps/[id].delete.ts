import { idParams } from '../../schemas'
import { deleteBemStep } from '../../services/bem'
import { bemStepSubject, logAccess } from '../../services/accessLog'

/** Removes a step of a running BEM. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = bemStepSubject(db, id)
  deleteBemStep(db, scope, id)
  logAccess(db, admin, { action: 'employee.change', subject: subject, detail: 'Abwesenheit/Gesundheit: Schritt gelöscht', objectId: id, always: true })
  return { ok: true }
})
