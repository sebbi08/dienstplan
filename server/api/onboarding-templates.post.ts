import { onboardingTemplateSchema } from '../schemas'
import { createOnboardingTemplate } from '../services/onboardingTemplates'

/** A new Vorlage of an Einarbeitungs-Checkliste at the end of the facility's list. */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'settings.facility')
  return { id: createOnboardingTemplate(useDb(), editor, editor.facilityId, await readValidatedBody(event, onboardingTemplateSchema.parse)) }
})
