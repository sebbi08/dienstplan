import { idParams, parentalLeaveSchema } from '../../schemas'
import { updateParentalLeave } from '../../services/parentalLeave'
import { logAccess, ownerSubject } from '../../services/accessLog'

/** Changes an Elternzeit of the facility's employee; answers the entries already in the plan then. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.contractEdit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, parentalLeaveSchema.parse)
  const db = useDb()
  const result = updateParentalLeave(db, admin, admin.facilityId, id, input)
  logAccess(db, admin, { action: 'employee.change', subject: ownerSubject(db, 'parentalLeave', id), detail: 'Abwesenheit/Gesundheit', objectId: id })
  return result
})
