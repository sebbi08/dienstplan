import { formRevisionParams } from '../../../../../schemas'
import { getTalkFormRevision } from '../../../../../services/staffTalks'
import { formSubject, logAccess } from '../../../../../services/accessLog'

/** One stored state of a talk's form („Stand vom …“; Leitung and Träger). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'talks.manage')
  // Never the manager's own talks: those are held by the Träger or another Leitung.
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { formId, revisionId } = await getValidatedRouterParams(event, formRevisionParams.parse)
  const db = useDb()
  const revision = getTalkFormRevision(db, scope, formId, revisionId)
  logAccess(db, admin, { action: 'employee.open', subject: formSubject(db, formId), detail: 'Mitarbeitergespräch: frühere Fassung', objectId: formId })
  return revision
})
