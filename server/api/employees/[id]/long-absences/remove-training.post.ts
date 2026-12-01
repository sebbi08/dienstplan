import { idParams, longAbsenceClosureLeaveSchema } from '../../../../schemas'
import { removeLongAbsenceTraining } from '../../../../services/longAbsence'

/**
 * „entfernen“ at „Fortbildung im Dienstplan – bitte entfernen“: the Fortbildung Pflichttermine put on the days of one of
 * the person's long absences (any kind the section shows) leaves the plan, each logged as a plan change and noted as
 * removed by hand; the plan needs plan.edit (403 forbidden, checked in the service). Health data: employees.sickness,
 * never the viewer's own. Answers the days.
 */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, longAbsenceClosureLeaveSchema.parse)
  return removeLongAbsenceTraining(useDb(), admin, scope, id, input)
})
