import { todayIso } from '../../../shared/domain/dates'
import type { SignRequestListDto } from '../../../shared/types/api'
import { listSignRequests } from '../../services/signRequests'

/**
 * Mitarbeitende → Unterschriften: the facility's requests to sign with every recipient's status, and the server's time
 * just before they were read (`listedAt`, sent back when the tab marks the returns seen).
 */
export default defineServiceHandler(async (event): Promise<SignRequestListDto> => {
  const sender = await requirePermission(event, 'signRequests.manage', { facility: 'active' })
  const listedAt = new Date().toISOString()
  return { requests: listSignRequests(useDb(), await withHomeGroup(event, sender), todayIso()), listedAt }
})
