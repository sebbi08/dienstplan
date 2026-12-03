import { todayIso } from '../../../shared/domain/dates'
import type { KeyEducatorsDto } from '../../../shared/types/api'
import { keyEducatorOverview } from '../../services/keyEducators'

/**
 * The tab „Bezugserzieher“ and its printout: the Bezugserzieher with their current children and those still to come, as
 * the viewer sees the children in the list. Office-only: the guard refuses the tablet (the service too, as defence).
 */
export default defineServiceHandler(async (event): Promise<KeyEducatorsDto> => {
  const viewer = await requireChildPermission(event, 'children.view', { office: true })
  return keyEducatorOverview(useDb(), viewer, todayIso())
})
