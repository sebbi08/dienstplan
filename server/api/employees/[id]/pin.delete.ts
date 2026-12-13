import { idParams } from '../../../schemas'
import { clearPin } from '../../../services/terminal'
import { assertPinManageable } from '../../../services/users'
import { employeeSubject, logAccess } from '../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  assertPinManageable(useDb(), admin, admin.facilityId, id)
  clearPin(useDb(), admin.facilityId, id)
  logAccess(useDb(), admin, { action: 'access.pin', subject: employeeSubject(useDb(), id), detail: 'PIN gelöscht' })
  return { ok: true }
})
