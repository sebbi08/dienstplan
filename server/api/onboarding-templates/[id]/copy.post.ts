import { idParams } from '../../../schemas'
import { copyOnboardingTemplate } from '../../../services/onboardingTemplates'

/** „Kopieren“: a copy of a Vorlage at the end of the facility's list. */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'settings.facility')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return { id: copyOnboardingTemplate(useDb(), editor, editor.facilityId, id) }
})
