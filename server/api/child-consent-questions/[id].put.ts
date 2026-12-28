import { consentQuestionSchema, idParams } from '../../schemas'
import { updateConsentQuestion } from '../../services/childConsents'

/**
 * Changes text (not once answered: 409 consent_question_text_locked), short name, area, hidden and „Mama / Papa
 * auswählen“ (`parentsChoice`; left out, hidden and the switch stay as they are).
 */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'settings.facility')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return updateConsentQuestion(useDb(), admin.facilityId, id, await readValidatedBody(event, consentQuestionSchema.parse))
})
