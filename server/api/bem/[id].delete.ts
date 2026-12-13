import { idParams } from '../../schemas'
import { deleteBem } from '../../services/bem'
import { logAccess, ownerSubject } from '../../services/accessLog'

/** Deletes a BEM started by mistake, only while nothing is answered (409 bem_state_invalid). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'bemProcess', id)
  deleteBem(db, scope, id)
  logAccess(db, admin, { action: 'employee.change', subject: subject, detail: 'Abwesenheit/Gesundheit gelöscht', objectId: id, always: true })
  return { ok: true }
})
