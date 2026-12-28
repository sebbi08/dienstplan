import { careTypeSchema, facilityItemParams } from '../../../../schemas'
import { updateCareType } from '../../../../services/careTypes'
import { assertFacilityInReach } from '../../../../services/facilities'

/** Changes a Betreuungsform of a facility (404 care_type_not_found for another facility's); who may: as the list. */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'settings.facility', { facility: 'none' })
  const { id, itemId } = await getValidatedRouterParams(event, facilityItemParams.parse)
  const db = useDb()
  // The facility first: the answer to another facility never depends on the body.
  assertFacilityInReach(db, user, id)
  const body = await readValidatedBody(event, careTypeSchema.parse)
  return updateCareType(db, id, itemId, body)
})
