import { todayIso } from '../../../../shared/domain/dates'
import { careFeeBulkQuery } from '../../../schemas'
import { careFeeBulkList } from '../../../services/careFees'

/** „Bescheinigungen drucken“: the children of the year with their computed letters (Leitung and Träger, office only). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.manage', { office: true })
  const { year } = await getValidatedQuery(event, careFeeBulkQuery.parse)
  return careFeeBulkList(useDb(), viewer, year, todayIso())
})
