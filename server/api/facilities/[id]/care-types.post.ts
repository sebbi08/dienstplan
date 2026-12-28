import { careTypeSchema, idParams } from '../../../schemas'
import { createCareType } from '../../../services/careTypes'
import { assertFacilityInReach } from '../../../services/facilities'

/** A new Betreuungsform of a facility: the Träger in any facility, the Leitung only in her own (403 otherwise). */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'settings.facility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  // The facility first: the answer to another facility never depends on the body.
  assertFacilityInReach(db, user, id)
  const body = await readValidatedBody(event, careTypeSchema.parse)
  return createCareType(db, id, body)
})
