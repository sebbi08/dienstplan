import { careFeeVersionSchema, facilityItemParams } from '../../../../schemas'
import { updateCareFeeVersion } from '../../../../services/careFees'
import { assertFacilityInReach } from '../../../../services/facilities'

/** Changes a price of the facility (404 care_fee_not_found for another facility's); who may: as the prices. */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'settings.facility', { facility: 'none' })
  const { id, itemId } = await getValidatedRouterParams(event, facilityItemParams.parse)
  const db = useDb()
  // The facility first: the answer to another facility never depends on the body.
  assertFacilityInReach(db, user, id)
  const body = await readValidatedBody(event, careFeeVersionSchema.parse)
  return updateCareFeeVersion(db, id, itemId, body)
})
