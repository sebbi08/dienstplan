import { facilityItemParams } from '../../../../schemas'
import { deleteCareFeeVersion } from '../../../../services/careFees'
import { assertFacilityInReach } from '../../../../services/facilities'

/** Deletes a price of the facility (404 care_fee_not_found for another facility's); who may: as the prices. */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'settings.facility', { facility: 'none' })
  const { id, itemId } = await getValidatedRouterParams(event, facilityItemParams.parse)
  const db = useDb()
  assertFacilityInReach(db, user, id)
  deleteCareFeeVersion(db, id, itemId)
  return { ok: true }
})
