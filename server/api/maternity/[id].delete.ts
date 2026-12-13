import { idParams, maternityDeleteQuery } from '../../schemas'
import { deleteMaternityCase } from '../../services/maternity'
import { logAccess, ownerSubject } from '../../services/accessLog'

/** Deletes a Mutterschutz case entered by mistake; with `?removeEntries=1` (plan.edit) also the days it booked in the plan. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { removeEntries } = await getValidatedQuery(event, maternityDeleteQuery.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'maternityCase', id)
  const result = deleteMaternityCase(db, admin, scope, id, removeEntries === '1')
  logAccess(db, admin, { action: 'employee.change', subject: subject, detail: 'Abwesenheit/Gesundheit gelöscht', objectId: id, always: true })
  return result
})
