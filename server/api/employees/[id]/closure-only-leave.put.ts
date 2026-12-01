import { parseIsoDate, todayIso } from '../../../../shared/domain/dates'
import { closureOnlyLeaveSchema, idParams } from '../../../schemas'
import { setClosureOnlyContract, setClosureOnlyLeave } from '../../../services/employees'

// „Urlaub nur an Schließtagen“ on or off from a year on (left out: the current one), or its „Vertraglicher
// Urlaubsanspruch“ (deprecated: counts nowhere, refused while the setting is on – closure_only_contract_locked): the same
// right and own-employee rule as saving the entitlement (leave/[year].put.ts).
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, closureOnlyLeaveSchema.parse)
  if ('contract' in body) {
    return setClosureOnlyContract(useDb(), admin.facilityId, id, {
      closureOnlyContract: body.contract, closureOnlyContractDays: body.contractDays ?? null,
    }, admin)
  }
  const year = body.fromYear ?? parseIsoDate(todayIso()).year
  return setClosureOnlyLeave(useDb(), admin.facilityId, id, body.enabled, year, admin)
})
