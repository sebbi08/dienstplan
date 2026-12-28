import { careFeeVersionSchema, facilityItemParams } from '../../../../schemas'
import { updateCareFeeVersion } from '../../../../services/careFees'
import { assertFacilityInReach } from '../../../../services/facilities'

/** Changes a price of the facility (404 care_fee_not_found for another facility's); who may: as the prices. */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'settings.facility', { facility: 'none' })
  const { id, itemId } = await getValidatedRouterParams(event, facilityItemParams.parse)
  const body = await readValidatedBody(event, careFeeVersionSchema.parse)
  const db = useDb()
  assertFacilityInReach(db, user, id)
  return updateCareFeeVersion(db, id, itemId, body)
})
