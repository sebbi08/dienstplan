import type { VisibilityDto } from '../../shared/domain/visibility'
import { getVisibility } from '../services/visibility'

/**
 * For the badges „Nur Leitung und Träger“: which rights only the leaders have in the facility the user works in. No
 * names; a viewer who is neither Leitung nor Träger gets an empty answer (checked in the service).
 */
export default defineServiceHandler(async (event): Promise<VisibilityDto> => {
  const user = await requireUser(event)
  return getVisibility(useDb(), user, requireFacility(event, user))
})
