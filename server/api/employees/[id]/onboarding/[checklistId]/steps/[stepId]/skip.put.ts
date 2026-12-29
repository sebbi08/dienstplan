import { onboardingSkipSchema, onboardingStepParams } from '../../../../../../../schemas'
import { employeeSubject, logAccess } from '../../../../../../../services/accessLog'
import { skipOnboardingStep, unskipOnboardingStep } from '../../../../../../../services/onboarding'

/** Marks a step „entfällt“ with a reason, or takes that back (reason null). */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, checklistId, stepId } = await getValidatedRouterParams(event, onboardingStepParams.parse)
  const { reason } = await readValidatedBody(event, onboardingSkipSchema.parse)
  const db = useDb()
  if (reason === null) unskipOnboardingStep(db, actor, actor.facilityId, id, checklistId, stepId)
  else skipOnboardingStep(db, actor, actor.facilityId, id, checklistId, stepId, reason)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: reason === null ? 'Einarbeitung: Schritt wieder offen' : 'Einarbeitung: Schritt entfällt', objectId: checklistId })
  return { ok: true }
})
