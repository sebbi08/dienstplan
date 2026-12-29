import { onboardingParams, onboardingUpdateSchema } from '../../../../schemas'
import { employeeSubject, logAccess } from '../../../../services/accessLog'
import { updateOnboarding } from '../../../../services/onboarding'

/** The head (Ansprechperson / Pat*in, Abschlussgespräch) and the Anmerkungen of a running checklist. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, checklistId } = await getValidatedRouterParams(event, onboardingParams.parse)
  const input = await readValidatedBody(event, onboardingUpdateSchema.parse)
  const db = useDb()
  updateOnboarding(db, actor, actor.facilityId, id, checklistId, input)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Einarbeitung: Angaben geändert', objectId: checklistId })
  return { ok: true }
})
