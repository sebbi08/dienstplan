import { formIdParams } from '../../../schemas'
import { deleteTalkForm } from '../../../services/staffTalks'
import { formSubject, logAccess } from '../../../services/accessLog'

/** Removes a form from its talk. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'talks.manage')
  // Never the manager's own talks: those are held by the Träger or another Leitung.
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const db = useDb()
  const subject = formSubject(db, formId)
  deleteTalkForm(db, scope, formId)
  logAccess(db, admin, { action: 'employee.change', subject, detail: 'Mitarbeitergespräch: Bogen gelöscht', objectId: formId, always: true })
  return { ok: true }
})
