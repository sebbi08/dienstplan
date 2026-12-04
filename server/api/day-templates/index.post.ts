import { dayTemplateSaveSchema } from '../../schemas'
import { saveDayTemplate } from '../../services/weekTemplates'

/** „Als Tagesvorlage speichern“ in the plan's day overview: one plan day as a Tagesvorlage (as saving a week). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  return saveDayTemplate(useDb(), admin.facilityId, await readValidatedBody(event, dayTemplateSaveSchema.parse))
})
