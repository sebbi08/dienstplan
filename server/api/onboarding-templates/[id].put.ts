import { idParams, onboardingTemplateSchema } from '../../schemas'
import { updateOnboardingTemplate } from '../../services/onboardingTemplates'

/** Changes a Vorlage; checklists already started keep their steps. */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'settings.facility')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  updateOnboardingTemplate(useDb(), editor, editor.facilityId, id, await readValidatedBody(event, onboardingTemplateSchema.parse))
  return { ok: true }
})
