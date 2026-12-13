import { idParams, trainingSchema } from '../../../schemas'
import { addTraining } from '../../../services/requirements'
import { employeeSubject, logAccess } from '../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const created = addTraining(db, admin.facilityId, id, await readValidatedBody(event, trainingSchema.parse))
  logAccess(db, admin, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Fortbildung eingetragen', objectId: created })
  return { id: created }
})
