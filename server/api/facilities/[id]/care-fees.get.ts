import { idParams } from '../../../schemas'
import { careFeeSettings } from '../../../services/careFees'
import { assertFacilityInReach } from '../../../services/facilities'

/**
 * The prices of a facility's Betreuungsformen and its rule for the month of entry and exit („Betreuungsformen und
 * Kosten“ in its card): the Träger any facility's (404 for one that does not exist), the Leitung only her own (403).
 */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'settings.facility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  assertFacilityInReach(db, user, id)
  return careFeeSettings(db, id)
})
