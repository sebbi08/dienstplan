import { emergencyConsentSchema, idParams } from '../../../schemas'
import { setEmployeeEmergencyConsent } from '../../../services/staffEmergencyConsent'
import { employeeSubject, logAccess } from '../../../services/accessLog'

/** Leitung and Träger record a written consent (with its day) or its withdrawal; the employee's own withdrawal wins. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, emergencyConsentSchema.parse)
  const db = useDb()
  const result = setEmployeeEmergencyConsent(db, admin, admin.facilityId, id, body)
  logAccess(db, admin, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Notfallkontakte: Einwilligung' })
  return result
})
