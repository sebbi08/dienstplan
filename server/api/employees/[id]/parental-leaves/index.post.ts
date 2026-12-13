import { idParams, parentalLeaveSchema } from '../../../../schemas'
import { createParentalLeave } from '../../../../services/parentalLeave'
import { employeeSubject, logAccess } from '../../../../services/accessLog'

/** „Elternzeit eintragen“ for the facility's employee; answers its id and the entries already in the plan then. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.contractEdit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, parentalLeaveSchema.parse)
  const db = useDb()
  const result = createParentalLeave(db, admin, admin.facilityId, id, input)
  logAccess(db, admin, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Abwesenheit/Gesundheit angelegt', objectId: result.id })
  return result
})
