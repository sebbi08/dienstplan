import { checkpointWal } from '../../../../../../../db/client'
import { onboardingSkipSchema, onboardingStepParams } from '../../../../../../../schemas'
import { employeeSubject, logAccess } from '../../../../../../../services/accessLog'
import { fileOnboardingPdfLater } from '../../../../../../../services/onboardingPdf'
import { skipOnboardingStep, unskipOnboardingStep } from '../../../../../../../services/onboarding'

/** Marks a step „entfällt“ with a reason, or takes that back (reason null; a finished checklist runs again, its PDF is deleted). The last open step completes the checklist: its PDF is filed. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, checklistId, stepId } = await getValidatedRouterParams(event, onboardingStepParams.parse)
  const { reason, status } = await readValidatedBody(event, onboardingSkipSchema.parse)
  const db = useDb()
  if (reason !== null) {
    fileOnboardingPdfLater(db, skipOnboardingStep(db, actor, actor.facilityId, id, checklistId, stepId, reason), renderHtmlPdf)
    logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Einarbeitung: Schritt entfällt', objectId: checklistId })
    return { ok: true }
  }
  const { reopened, pdfDeleted } = unskipOnboardingStep(db, actor, actor.facilityId, id, checklistId, stepId, status)
  logAccess(db, actor, {
    action: 'employee.change', subject: employeeSubject(db, id), detail: reopened ? `Einarbeitung: fertige Liste wieder geöffnet${pdfDeleted ? ', PDF gelöscht' : ''}` : 'Einarbeitung: Schritt wieder offen',
    objectId: checklistId, always: reopened,
  })
  // The bytes of the deleted PDF leave the WAL file at once, as with any deleted document.
  if (pdfDeleted) checkpointWal(useSqlite())
  return { ok: true }
})
