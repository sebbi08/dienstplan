import { documentResponseHeaders } from '../../../../../lib/documentHttp'
import { onboardingParams } from '../../../../../schemas'
import { employeeSubject, logAccess } from '../../../../../services/accessLog'
import { printOnboarding } from '../../../../../services/onboardingPdf'

/** „Drucken“: the checklist as it is now, as a PDF shown in the browser. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, checklistId } = await getValidatedRouterParams(event, onboardingParams.parse)
  const db = useDb()
  const data = await printOnboarding(db, actor, actor.facilityId, id, checklistId, renderHtmlPdf)
  logAccess(db, actor, { action: 'employee.print', subject: employeeSubject(db, id), detail: 'Einarbeitung', objectId: checklistId })
  setResponseHeaders(event, documentResponseHeaders({ mimeType: 'application/pdf', fileName: 'Einarbeitung.pdf' }, false))
  return data
})
