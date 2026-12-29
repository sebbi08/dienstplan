import { onboardingParams, onboardingReasonSchema } from '../../../../../schemas'
import { employeeSubject, logAccess } from '../../../../../services/accessLog'
import { stopOnboarding } from '../../../../../services/onboarding'

/** „Einarbeitung abbrechen“ with a reason. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, checklistId } = await getValidatedRouterParams(event, onboardingParams.parse)
  const { reason } = await readValidatedBody(event, onboardingReasonSchema.parse)
  const db = useDb()
  stopOnboarding(db, actor, actor.facilityId, id, checklistId, reason)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Einarbeitung abgebrochen', objectId: checklistId })
  return { ok: true }
})
