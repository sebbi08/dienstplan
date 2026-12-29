import { idParams, onboardingStartSchema } from '../../../schemas'
import { employeeSubject, logAccess } from '../../../services/accessLog'
import { startOnboarding } from '../../../services/onboarding'

/** „Einarbeitung starten“ (needs the key of the folder the Vorlage files into, checked by the service). */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { templateId } = await readValidatedBody(event, onboardingStartSchema.parse)
  const db = useDb()
  const checklistId = startOnboarding(db, actor, actor.facilityId, id, templateId)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Einarbeitung gestartet', objectId: checklistId })
  return { id: checklistId }
})
