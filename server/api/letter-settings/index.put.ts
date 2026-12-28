import { letterSettingsSchema } from '../../schemas'
import { saveLetterSettings } from '../../services/careFees'
import type { LetterSettingsInput } from '../../../shared/types/api'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'settings.facility')
  // The parts' names are checked by the service (400 letter_items_invalid).
  const input = await readValidatedBody(event, letterSettingsSchema.parse) as LetterSettingsInput
  return saveLetterSettings(useDb(), admin.facilityId, input, admin.id)
})
