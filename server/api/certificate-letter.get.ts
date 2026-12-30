import { todayIso } from '../../shared/domain/dates'
import { certificateLetterDraft } from '../services/certificateLetter'

/** „Führungszeugnis anfordern“ for a person who is not in the app yet (Leitung and Träger, by their role). */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'employees.view')
  return certificateLetterDraft(useDb(), user, user.facilityId, null, todayIso())
})
