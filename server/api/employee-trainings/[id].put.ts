import { idParams, trainingSchema } from '../../schemas'
import { updateTraining } from '../../services/requirements'
import { logAccess, ownerSubject } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  updateTraining(db, admin.facilityId, id, await readValidatedBody(event, trainingSchema.parse))
  logAccess(db, admin, { action: 'employee.change', subject: ownerSubject(db, 'employeeTraining', id), detail: 'Fortbildung', objectId: id })
  return { ok: true }
})
