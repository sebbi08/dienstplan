import { todayIso } from '../../shared/domain/dates'
import { runningOnboardings } from '../services/onboarding'

/** Mitarbeitende → Unterschriften: the running Einarbeitungs-Checklisten of the facility in folders the viewer may use. */
export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.view')
  return runningOnboardings(useDb(), viewer, viewer.facilityId, todayIso())
})
