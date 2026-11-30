import { parseIsoDate, todayIso } from '../../../../shared/domain/dates'
import { closureOnlyLeaveSchema, idParams } from '../../../schemas'
import { setClosureOnlyLeave } from '../../../services/employees'

// „Urlaub nur an Schließtagen“ on or off from a year on (left out: the current one): the same right and own-employee rule
// as saving the entitlement (leave/[year].put.ts).
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { enabled, fromYear } = await readValidatedBody(event, closureOnlyLeaveSchema.parse)
  const year = fromYear ?? parseIsoDate(todayIso()).year
  return setClosureOnlyLeave(useDb(), admin.facilityId, id, enabled, year, admin)
})
