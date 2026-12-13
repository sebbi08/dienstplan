import { idParams } from '../../schemas'
import { deleteRequirementRecord } from '../../services/requirements'
import { logAccess, ownerSubject } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'employeeRequirement', id)
  deleteRequirementRecord(db, admin.facilityId, id)
  logAccess(db, admin, { action: 'employee.change', subject, detail: 'Pflichttermin gelöscht', objectId: id, always: true })
  return { ok: true }
})
