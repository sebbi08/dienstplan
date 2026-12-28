import { vacationStampSchema } from '../../../schemas'
import { returnVacationDay } from '../../../services/vacationStamps'

/**
 * „Urlaubstag zurückgeben“ on a day stamped on Urlaub: whoever may edit the person's leave (employees.edit, as the
 * entitlement); the service checks the facility, the own day (Träger only) and that the day has the hint.
 */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { employeeId, date } = await readValidatedBody(event, vacationStampSchema.parse)
  returnVacationDay(useDb(), admin, admin.facilityId, employeeId, date)
  return { ok: true }
})
