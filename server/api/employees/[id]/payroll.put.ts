import { checkpointWal } from '../../../db/client'
import { idParams, payrollSchema } from '../../../schemas'
import { setPayroll } from '../../../services/employeePayroll'
import { employeeSubject, logAccess } from '../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.payroll')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  setPayroll(db, actor.facilityId, id, await readValidatedBody(event, payrollSchema.parse))
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Lohn und Steuer' })
  // Replaced or cleared values (IBAN, Steuer-ID ...) leave the WAL file at once, as with the documents.
  checkpointWal(useSqlite())
  return { ok: true }
})
