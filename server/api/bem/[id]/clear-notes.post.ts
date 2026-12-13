import { idParams } from '../../../schemas'
import { clearBemNotes } from '../../../services/bem'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** „Gesprächsnotizen löschen“ of a declined BEM (consent withdrawn): clears the texts of its talks and measures. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const cleared = clearBemNotes(db, scope, id)
  logAccess(db, admin, { action: 'employee.change', subject: ownerSubject(db, 'bemProcess', id), detail: 'Abwesenheit/Gesundheit: Notizen gelöscht', objectId: id, always: true })
  return { cleared }
})
