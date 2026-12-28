import { vacationStampSchema } from '../../../schemas'
import { acknowledgeVacationStamp } from '../../../services/vacationStamps'

/** „Zur Kenntnis genommen“ of a day stamped on Urlaub: whoever sees the Zeiterfassung (time.manage; own day: Träger only). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'time.manage')
  const { employeeId, date } = await readValidatedBody(event, vacationStampSchema.parse)
  acknowledgeVacationStamp(useDb(), admin, admin.facilityId, employeeId, date)
  return { ok: true }
})
