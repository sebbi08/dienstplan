import { idParams, maternityBookingSchema } from '../../../schemas'
import { bookMaternity } from '../../../services/maternity'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/**
 * „Schutzfristen eintragen“ / „Beschäftigungsverbot eintragen“: writes the code on the employee's working days of the
 * period (409 cells_occupied for planned duties unless `overwrite`); `removeClosureLeave` also replaces the Urlaub
 * closures booked there; the plan needs plan.edit (403 forbidden).
 */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { kind, overwrite, afterBirthOnly, removeClosureLeave } = await readValidatedBody(event, maternityBookingSchema.parse)
  const db = useDb()
  const result = bookMaternity(db, admin, scope, id, kind, overwrite, { afterBirthOnly, removeClosureLeave })
  logAccess(db, admin, { action: 'employee.change', subject: ownerSubject(db, 'maternityCase', id), detail: 'Abwesenheit/Gesundheit', objectId: id })
  return result
})
