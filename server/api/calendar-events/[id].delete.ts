import { can } from '../../../shared/domain/permissions'
import { idParams } from '../../schemas'
import { deleteCalendarEvent } from '../../services/calendar'

/**
 * A „Pflichttermin“ only for whoever may also enter Pflichttermine (employees.edit); its confirmed entries stay. One whose
 * Fortbildung is in the plan only for whoever may also edit the plan (plan.edit): its Fortbildung entries go with it.
 */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'calendar.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  deleteCalendarEvent(useDb(), admin.facilityId, id, {
    mayRecord: can(admin.permissions, 'employees.edit'), mayPlan: can(admin.permissions, 'plan.edit'), actor: admin,
  })
  return { ok: true }
})
