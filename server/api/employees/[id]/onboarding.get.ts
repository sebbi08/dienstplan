import { todayIso } from '../../../../shared/domain/dates'
import { idParams } from '../../../schemas'
import { employeeOnboarding } from '../../../services/onboarding'

/** The Einarbeitungs-Checklisten of an employee in folders the viewer may use, and the Vorlagen to start one from. */
export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return employeeOnboarding(useDb(), viewer, viewer.facilityId, id, todayIso())
})
