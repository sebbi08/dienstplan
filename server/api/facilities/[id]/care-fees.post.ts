import { careFeeVersionCreateSchema, idParams } from '../../../schemas'
import { createCareFeeVersion } from '../../../services/careFees'
import { assertFacilityInReach } from '../../../services/facilities'

/** A new price of a Betreuungsform of the facility from a day on (404 care_type_not_found for another facility's). */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'settings.facility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  // The facility first: the answer to another facility never depends on the body.
  assertFacilityInReach(db, user, id)
  const { careTypeId, ...input } = await readValidatedBody(event, careFeeVersionCreateSchema.parse)
  return createCareFeeVersion(db, id, careTypeId, input)
})
