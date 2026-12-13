import { idParams } from '../../schemas'
import { deleteTalk } from '../../services/staffTalks'
import { logAccess, ownerSubject } from '../../services/accessLog'

/** Deletes a talk with all its forms. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'talks.manage')
  // Never the manager's own talks: those are held by the Träger or another Leitung.
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'staffTalk', id)
  deleteTalk(db, scope, id)
  logAccess(db, admin, { action: 'employee.change', subject, detail: 'Mitarbeitergespräch gelöscht', objectId: id, always: true })
  return { ok: true }
})
