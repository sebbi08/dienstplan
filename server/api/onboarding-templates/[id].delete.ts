import { idParams } from '../../schemas'
import { deleteOnboardingTemplate } from '../../services/onboardingTemplates'

/** Deletes a Vorlage; checklists started from it stay. */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'settings.facility')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  deleteOnboardingTemplate(useDb(), editor, editor.facilityId, id)
  return { ok: true }
})
