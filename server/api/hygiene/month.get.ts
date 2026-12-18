import { monthParams } from '../../schemas'
import { hygieneMonth } from '../../services/hygiene'

/** „Hygieneplan“ → Monatsübersicht (and its printout) of the active facility. */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'hygiene.edit', { facility: 'active' })
  const { year, month } = await getValidatedQuery(event, monthParams.parse)
  return hygieneMonth(useDb(), editor.facilityId, year, month)
})
