import { weekTemplateListQuery } from '../../schemas'
import { listWeekTemplates } from '../../services/weekTemplates'

/** The facility's week templates; `?kind=day` its Tagesvorlagen (same table, same rights). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  const { kind } = await getValidatedQuery(event, weekTemplateListQuery.parse)
  return listWeekTemplates(useDb(), admin.facilityId, kind)
})
