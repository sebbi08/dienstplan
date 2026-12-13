import { formIdParams } from '../../../../schemas'
import { reopenTalkForm } from '../../../../services/staffTalks'
import { formSubject, logAccess } from '../../../../services/accessLog'

/** „Wieder öffnen“: a submitted self form is open to the employee again. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'talks.manage')
  // Never the manager's own talks: those are held by the Träger or another Leitung.
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const db = useDb()
  reopenTalkForm(db, scope, formId)
  logAccess(db, admin, { action: 'employee.change', subject: formSubject(db, formId), detail: 'Mitarbeitergespräch: Bogen wieder geöffnet', objectId: formId, always: true })
  return { ok: true }
})
