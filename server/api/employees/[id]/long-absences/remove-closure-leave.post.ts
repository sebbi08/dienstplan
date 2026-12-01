import { idParams, longAbsenceClosureLeaveSchema } from '../../../../schemas'
import { removeLongAbsenceClosureLeave } from '../../../../services/longAbsence'

/**
 * „entfernen“ at „Schließtag als Urlaub gebucht“: the Urlaub closures booked on the days of one of the person's long
 * absences (any kind the section shows) leaves the plan, each logged as a plan change; the plan needs plan.edit (403
 * forbidden, checked in the service). Health data: employees.sickness, never the viewer's own. Answers the days.
 */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, longAbsenceClosureLeaveSchema.parse)
  return removeLongAbsenceClosureLeave(useDb(), admin, scope, id, input)
})
