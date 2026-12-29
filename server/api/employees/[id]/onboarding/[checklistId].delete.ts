import { onboardingParams } from '../../../../schemas'
import { employeeSubject, logAccess } from '../../../../services/accessLog'
import { deleteOnboarding } from '../../../../services/onboarding'

/** Deletes a checklist started by mistake (only while nobody has ever signed). */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, checklistId } = await getValidatedRouterParams(event, onboardingParams.parse)
  const db = useDb()
  deleteOnboarding(db, actor, actor.facilityId, id, checklistId)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Einarbeitung gelöscht', objectId: checklistId, always: true })
  return { ok: true }
})
