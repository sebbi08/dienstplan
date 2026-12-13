import { formIdParams } from '../../../../schemas'
import { releaseTalkForm } from '../../../../services/staffTalks'
import { formSubject, logAccess } from '../../../../services/accessLog'

/** „Zum Ausfüllen freigeben“ (a self form in draft goes to the employee). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'talks.manage')
  // Never the manager's own talks: those are held by the Träger or another Leitung.
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const db = useDb()
  releaseTalkForm(db, scope, formId)
  logAccess(db, admin, { action: 'employee.change', subject: formSubject(db, formId), detail: 'Mitarbeitergespräch: Bogen freigegeben', objectId: formId, always: true })
  return { ok: true }
})
