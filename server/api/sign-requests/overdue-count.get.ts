import { todayIso } from '../../../shared/domain/dates'
import type { SignRequestCountsDto } from '../../../shared/types/api'
import { signRequestCounts } from '../../services/signRequests'

/**
 * The senders' counts at „Mitarbeitende“ and its tab „Unterschriften“: how many of the requests they see are overdue,
 * and how many recipients signed or declined since the account last opened the tab (one fetch for both).
 */
export default defineServiceHandler(async (event): Promise<SignRequestCountsDto> => {
  const sender = await requirePermission(event, 'signRequests.manage', { facility: 'active' })
  return signRequestCounts(useDb(), await withHomeGroup(event, sender), todayIso())
})
