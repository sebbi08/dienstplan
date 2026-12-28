import { todayIso } from '../../../../shared/domain/dates'
import { careFeeDraftQuery, idParams } from '../../../schemas'
import { careFeeDraft } from '../../../services/careFees'

/**
 * „Betreuungskosten-Bescheinigung“: the computed letter of the child for a year (Leitung and Träger, office only – the
 * guard refuses the tablet). With `from` and `to` (both): the amounts for that period, changed by hand.
 */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.manage', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { year, from, to } = await getValidatedQuery(event, careFeeDraftQuery.parse)
  const period = from !== undefined && to !== undefined ? { from, to } : null
  return careFeeDraft(useDb(), viewer, id, year, period, todayIso())
})
