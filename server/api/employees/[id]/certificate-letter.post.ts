import { idParams } from '../../../schemas'
import { employeeSubject, logAccess } from '../../../services/accessLog'
import { assertCertificatePrint } from '../../../services/certificateLetter'

/** „Drucken“ of the letter for an employee: only the entry in the Zugriffsprotokoll, no content is sent. */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  assertCertificatePrint(db, user, user.facilityId, id)
  logAccess(db, user, { action: 'employee.print', subject: employeeSubject(db, id), detail: 'Führungszeugnis anfordern' })
  return { ok: true }
})
