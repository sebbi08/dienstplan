import { todayIso } from '../../../shared/domain/dates'
import { seesProtectedCodes } from '../../lib/protectedCodes'
import { timeMonthQuery } from '../../schemas'
import { getTimePage, seesLeaveOf } from '../../services/timeSummary'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'time.manage')
  const { employeeId, year, month } = await getValidatedQuery(event, timeMonthQuery.parse)
  // Mutterschutz and Beschäftigungsverbot only for whoever may see the case (else „abwesend“); the box „Übersicht“
  // carries the leave only for whoever may see the person's leave account.
  return getTimePage(useDb(), admin.facilityId, employeeId, year, month, todayIso(), undefined, seesProtectedCodes(admin), seesLeaveOf(admin, employeeId))
})
