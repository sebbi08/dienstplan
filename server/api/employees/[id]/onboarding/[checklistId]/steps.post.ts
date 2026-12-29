import { onboardingParams, onboardingStepSchema } from '../../../../../schemas'
import { employeeSubject, logAccess } from '../../../../../services/accessLog'
import { addOnboardingStep } from '../../../../../services/onboarding'

/** A step for this person only. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, checklistId } = await getValidatedRouterParams(event, onboardingParams.parse)
  const step = await readValidatedBody(event, onboardingStepSchema.parse)
  const db = useDb()
  addOnboardingStep(db, actor, actor.facilityId, id, checklistId, step)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Einarbeitung: Schritt ergänzt', objectId: checklistId })
  return { ok: true }
})
