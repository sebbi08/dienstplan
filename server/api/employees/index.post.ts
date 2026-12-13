import { employeeCreateSchema } from '../../schemas'
import { createEmployee } from '../../services/employees'
import { employeeSubject, logAccess } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.edit')
  const body = await readValidatedBody(event, employeeCreateSchema.parse)
  const db = useDb()
  const created = createEmployee(db, actor, actor.facilityId, body)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, created), detail: 'angelegt' })
  return { id: created }
})
