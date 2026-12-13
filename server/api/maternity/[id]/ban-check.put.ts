import { todayIso } from '../../../../shared/domain/dates'
import { idParams } from '../../../schemas'
import { checkMaternityBan } from '../../../services/maternity'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** „Beschäftigungsverbot geprüft“: ends the reminder to check a ban for the case (today). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  checkMaternityBan(db, scope, id, todayIso())
  logAccess(db, admin, { action: 'employee.change', subject: ownerSubject(db, 'maternityCase', id), detail: 'Abwesenheit/Gesundheit', objectId: id })
  return { ok: true }
})
