import { todayIso } from '../../../../shared/domain/dates'
import { childPrintQuery, idParams } from '../../../schemas'
import { childPrintSheet } from '../../../services/childPrint'

/**
 * „Kinderakte drucken“: the chosen sections of one child's record for its printout. Whoever reads the record with the
 * own account in the office (the service refuses the tablet and reads the record as the record page does).
 */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { sections } = await getValidatedQuery(event, childPrintQuery.parse)
  const now = new Date()
  return childPrintSheet(useDb(), viewer, id, sections, todayIso(now), now)
})
