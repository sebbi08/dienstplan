import { checkpointWal } from '../../../../../../../db/client'
import { onboardingSignatureRemovalSchema, onboardingStepParams } from '../../../../../../../schemas'
import { employeeSubject, logAccess } from '../../../../../../../services/accessLog'
import { removeOnboardingSignature } from '../../../../../../../services/onboarding'
import { fileOnboardingPdfLater } from '../../../../../../../services/onboardingPdf'

/** Takes back a signature made by mistake, with a reason (kept in the history). A finished checklist runs again, its PDF is deleted. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, checklistId, stepId } = await getValidatedRouterParams(event, onboardingStepParams.parse)
  const { role, reason, status } = await readValidatedBody(event, onboardingSignatureRemovalSchema.parse)
  const db = useDb()
  const change = removeOnboardingSignature(db, actor, actor.facilityId, id, checklistId, stepId, role, reason, status)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: `Einarbeitung: Unterschrift zurückgenommen${change.reopened ? ', fertige Liste wieder geöffnet' : ''}${change.pdfDeleted ? ', PDF gelöscht' : ''}`, objectId: checklistId, always: true })
  // The bytes of the deleted PDF leave the WAL file at once, as with any deleted document.
  if (change.pdfDeleted) checkpointWal(useSqlite())
  fileOnboardingPdfLater(db, change, renderHtmlPdf)
  return { ok: true }
})
