import { todayIso } from '../../../../shared/domain/dates'
import { idParams } from '../../../schemas'
import { bemInvitation } from '../../../services/bem'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** The BEM invitation to print; the employee's address only with employees.personal. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const result = bemInvitation(db, admin, scope, id, todayIso())
  logAccess(db, admin, { action: 'employee.print', subject: ownerSubject(db, 'bemProcess', id), objectId: id, detail: 'Abwesenheit/Gesundheit' })
  return result
})
