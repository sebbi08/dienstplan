import { onboardingStepParams, onboardingStepTextSchema } from '../../../../../../schemas'
import { employeeSubject, logAccess } from '../../../../../../services/accessLog'
import { changeOnboardingStep } from '../../../../../../services/onboarding'

/** Changes the text of a step nobody has signed yet, for this person only. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, checklistId, stepId } = await getValidatedRouterParams(event, onboardingStepParams.parse)
  const input = await readValidatedBody(event, onboardingStepTextSchema.parse)
  const db = useDb()
  changeOnboardingStep(db, actor, actor.facilityId, id, checklistId, stepId, input)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Einarbeitung: Schritt geändert', objectId: checklistId })
  return { ok: true }
})
