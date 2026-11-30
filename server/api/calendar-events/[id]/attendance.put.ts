import { todayIso } from '../../../../shared/domain/dates'
import { can } from '../../../../shared/domain/permissions'
import { eventAttendanceSchema, idParams } from '../../../schemas'
import { confirmEventAttendance } from '../../../services/eventRequirements'

/**
 * Saves „Teilnahme bestätigen“: each ticked person gets the Pflichttermin entry, the others lose the one from here – and,
 * when its Fortbildung is in the plan, their Fortbildung entries from it (only with plan.edit; the service says 403).
 */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { employeeIds } = await readValidatedBody(event, eventAttendanceSchema.parse)
  const planEntries = confirmEventAttendance(useDb(), admin.facilityId, id, employeeIds, todayIso(), new Date(), {
    actor: admin, mayPlan: can(admin.permissions, 'plan.edit'),
  })
  return { ok: true, planEntries }
})
