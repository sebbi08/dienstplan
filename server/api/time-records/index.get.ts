import { z } from 'zod'
import { todayIso } from '../../../shared/domain/dates'
import { seesProtectedCodes } from '../../lib/protectedCodes'
import { timeMonthQuery } from '../../schemas'
import { getTimeMonth } from '../../services/timeTracking'
import { getTimePage, seesLeaveOf } from '../../services/timeSummary'

/** `summary=1`: the time page's box „Übersicht“ too (the printed sheet leaves it out). */
const query = timeMonthQuery.extend({ summary: z.literal('1').optional() })

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'time.manage')
  const { employeeId, year, month, summary } = await getValidatedQuery(event, query.parse)
  // Mutterschutz and Beschäftigungsverbot only for whoever may see the case (else „abwesend“); the box „Übersicht“
  // carries the leave only for whoever may see the person's leave account.
  const showsProtected = seesProtectedCodes(admin)
  if (!summary) return getTimeMonth(useDb(), admin.facilityId, employeeId, year, month, todayIso(), undefined, showsProtected)
  return getTimePage(useDb(), admin.facilityId, employeeId, year, month, todayIso(), undefined, showsProtected, seesLeaveOf(admin, employeeId))
})
