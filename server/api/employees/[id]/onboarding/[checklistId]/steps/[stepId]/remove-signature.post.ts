import { onboardingSignatureRemovalSchema, onboardingStepParams } from '../../../../../../../schemas'
import { employeeSubject, logAccess } from '../../../../../../../services/accessLog'
import { removeOnboardingSignature } from '../../../../../../../services/onboarding'

/** Takes back a signature made by mistake, with a reason (kept in the history). */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, checklistId, stepId } = await getValidatedRouterParams(event, onboardingStepParams.parse)
  const { role, reason } = await readValidatedBody(event, onboardingSignatureRemovalSchema.parse)
  const db = useDb()
  removeOnboardingSignature(db, actor, actor.facilityId, id, checklistId, stepId, role, reason)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Einarbeitung: Unterschrift zurückgenommen', objectId: checklistId, always: true })
  return { ok: true }
})
