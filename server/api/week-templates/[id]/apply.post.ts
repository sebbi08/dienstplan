import { idParams, weekTemplateApplySchema } from '../../../schemas'
import { applyWeekTemplate } from '../../../services/weekTemplates'

/** „Vorlage einsetzen“ in the plan's week row: „Nur leere Felder füllen“ (default) or „Dienste ersetzen“. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { weekStart, mode } = await readValidatedBody(event, weekTemplateApplySchema.parse)
  return applyWeekTemplate(useDb(), admin, admin.facilityId, id, weekStart, mode)
})
