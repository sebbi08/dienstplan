import { todayIso } from '../../../../shared/domain/dates'
import { idParams } from '../../../schemas'
import { certificateLetterDraft } from '../../../services/certificateLetter'

/** „Führungszeugnis anfordern“ for an employee: what the letter starts with (Leitung and Träger, by their role). */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return certificateLetterDraft(useDb(), user, user.facilityId, id, todayIso())
})
