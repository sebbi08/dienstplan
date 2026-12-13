import { formIdParams } from '../../../schemas'
import { getTalkForm } from '../../../services/staffTalks'
import { formSubject, logAccess } from '../../../services/accessLog'

/** One form of the facility's talks with its talk and the names for the printout (Leitung and Träger). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'talks.manage')
  // Never the manager's own talks: those are held by the Träger or another Leitung.
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const db = useDb()
  const form = getTalkForm(db, scope, formId)
  // The print pages ask with print=1: a print, written every time.
  const print = getQuery(event).print === '1'
  logAccess(db, admin, { action: print ? 'employee.print' : 'employee.open', subject: formSubject(db, formId), detail: 'Mitarbeitergespräch', objectId: formId })
  return form
})
