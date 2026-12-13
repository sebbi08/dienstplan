import { idParams } from '../../schemas'
import { deleteLongAbsence } from '../../services/longAbsence'
import { logAccess, ownerSubject } from '../../services/accessLog'

/** Deletes a long absence entered by mistake; no plan entry is touched. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'longAbsence', id)
  deleteLongAbsence(db, scope, id)
  logAccess(db, admin, { action: 'employee.change', subject: subject, detail: 'Abwesenheit/Gesundheit gelöscht', objectId: id, always: true })
  return { ok: true }
})
