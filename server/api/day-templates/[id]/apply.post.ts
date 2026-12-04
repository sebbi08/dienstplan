import { dayTemplateApplySchema, idParams } from '../../../schemas'
import { applyDayTemplate } from '../../../services/weekTemplates'

/** „Tagesvorlage einsetzen“ in the plan's day overview (as „Vorlage einsetzen“ for a week). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { date, mode } = await readValidatedBody(event, dayTemplateApplySchema.parse)
  return applyDayTemplate(useDb(), admin, admin.facilityId, id, date, mode)
})
