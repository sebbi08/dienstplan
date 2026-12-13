import { contractSchema, idParams } from '../../../schemas'
import { setContract } from '../../../services/employees'
import { employeeSubject, logAccess } from '../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const provider = await requirePermission(event, 'employees.contractEdit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  setContract(db, provider.facilityId, id, await readValidatedBody(event, contractSchema.parse))
  logAccess(db, provider, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Vertragsangaben' })
  return { ok: true }
})
