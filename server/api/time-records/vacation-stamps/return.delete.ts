import { vacationStampSchema } from '../../../schemas'
import { undoVacationReturn } from '../../../services/vacationStamps'

/** „Rückgabe zurücknehmen“: the same right and rules as giving the day back (return.post.ts). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { employeeId, date } = await getValidatedQuery(event, vacationStampSchema.parse)
  undoVacationReturn(useDb(), admin, admin.facilityId, employeeId, date)
  return { ok: true }
})
