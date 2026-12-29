import { onboardingParams } from '../../../../../schemas'
import { employeeSubject, logAccess } from '../../../../../services/accessLog'
import { createOnboardingPdf } from '../../../../../services/onboardingPdf'

/** „PDF erstellen“: files the PDF of a complete checklist that has none (it failed, or was deleted). */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, checklistId } = await getValidatedRouterParams(event, onboardingParams.parse)
  const db = useDb()
  const documentId = await createOnboardingPdf(db, actor, actor.facilityId, id, checklistId, renderHtmlPdf)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Einarbeitung: PDF abgelegt', objectId: checklistId })
  return { documentId }
})
