import { closureOnlyLeaveSchema, idParams } from '../../../schemas'
import { setClosureOnlyLeave } from '../../../services/employees'

// „Urlaub nur an Schließtagen“: the same right and own-employee rule as saving the entitlement (leave/[year].put.ts).
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { enabled } = await readValidatedBody(event, closureOnlyLeaveSchema.parse)
  setClosureOnlyLeave(useDb(), admin.facilityId, id, enabled, admin)
  return { ok: true }
})
