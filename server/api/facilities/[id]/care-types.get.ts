import { idParams } from '../../../schemas'
import { listCareTypes } from '../../../services/careTypes'
import { assertFacilityInReach } from '../../../services/facilities'

/**
 * The Betreuungsformen of a facility, for the part „Betreuungsformen und Kosten“ of its card (Einstellungen →
 * Einrichtung): the Träger any facility's (settings.otherFacility, 404 for one that does not exist), the Leitung only her
 * own facility's (403 otherwise). The child pages read the active facility's list from GET /api/care-types.
 */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'settings.facility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  assertFacilityInReach(db, user, id)
  return listCareTypes(db, id)
})
