import { bemStepCreateSchema, idParams } from '../../../schemas'
import { addBemStep } from '../../../services/bem'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** Adds a talk, measure or note to a running BEM; answers its id. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { kind, ...input } = await readValidatedBody(event, bemStepCreateSchema.parse)
  const db = useDb()
  const created = addBemStep(db, scope, id, kind, input)
  logAccess(db, admin, { action: 'employee.change', subject: ownerSubject(db, 'bemProcess', id), detail: 'Abwesenheit/Gesundheit', objectId: id })
  return { id: created }
})
