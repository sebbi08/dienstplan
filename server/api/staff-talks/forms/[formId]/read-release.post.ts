import { formIdParams, readReleaseSchema } from '../../../../schemas'
import { setTalkFormReadRelease } from '../../../../services/staffTalks'
import { formSubject, logAccess } from '../../../../services/accessLog'

/** „Zum Lesen freigeben“ (released: true) or takes it back (false) for an assessment. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'talks.manage')
  // Never the manager's own talks: those are held by the Träger or another Leitung.
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const { released } = await readValidatedBody(event, readReleaseSchema.parse)
  const db = useDb()
  setTalkFormReadRelease(db, scope, formId, released)
  logAccess(db, admin, {
    action: 'employee.change', subject: formSubject(db, formId), objectId: formId, always: true,
    detail: released ? 'Mitarbeitergespräch: zum Lesen freigegeben' : 'Mitarbeitergespräch: Lesefreigabe zurückgenommen',
  })
  return { ok: true }
})
