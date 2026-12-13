import { idParams } from '../../schemas'
import { deleteParentalLeave } from '../../services/parentalLeave'
import { logAccess, ownerSubject } from '../../services/accessLog'

/** Deletes an Elternzeit entered by mistake. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.contractEdit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'parentalLeave', id)
  deleteParentalLeave(db, admin.facilityId, id)
  logAccess(db, admin, { action: 'employee.change', subject: subject, detail: 'Abwesenheit/Gesundheit gelöscht', objectId: id, always: true })
  return { ok: true }
})
