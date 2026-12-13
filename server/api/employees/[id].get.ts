import { todayIso } from '../../../shared/domain/dates'
import { idParams } from '../../schemas'
import { getEmployee } from '../../services/employees'
import { employeeSubject, logAccess } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  // The viewer's own permissions decide the contract data and the personnel file blocks (absent without the key).
  const db = useDb()
  const result = getEmployee(db, viewer.facilityId, id, todayIso(), viewer.permissions)
  logAccess(db, viewer, { action: 'employee.open', subject: employeeSubject(db, id) })
  return result
})
