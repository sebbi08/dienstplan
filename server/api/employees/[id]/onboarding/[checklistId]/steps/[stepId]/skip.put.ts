import { onboardingSkipSchema, onboardingStepParams } from '../../../../../../../schemas'
import { employeeSubject, logAccess } from '../../../../../../../services/accessLog'
import { fileOnboardingPdfLater } from '../../../../../../../services/onboardingPdf'
import { skipOnboardingStep, unskipOnboardingStep } from '../../../../../../../services/onboarding'

/** Marks a step „entfällt“ with a reason, or takes that back (reason null). The last open step completes the checklist: its PDF is filed. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, checklistId, stepId } = await getValidatedRouterParams(event, onboardingStepParams.parse)
  const { reason } = await readValidatedBody(event, onboardingSkipSchema.parse)
  const db = useDb()
  if (reason === null) unskipOnboardingStep(db, actor, actor.facilityId, id, checklistId, stepId)
  else fileOnboardingPdfLater(db, skipOnboardingStep(db, actor, actor.facilityId, id, checklistId, stepId, reason), renderHtmlPdf)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: reason === null ? 'Einarbeitung: Schritt wieder offen' : 'Einarbeitung: Schritt entfällt', objectId: checklistId })
  return { ok: true }
})
