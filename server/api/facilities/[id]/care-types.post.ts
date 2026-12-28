import { careTypeSchema, idParams } from '../../../schemas'
import { createCareType } from '../../../services/careTypes'
import { assertFacilityInReach } from '../../../services/facilities'

/** A new Betreuungsform of a facility: the Träger in any facility, the Leitung only in her own (403 otherwise). */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'settings.facility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, careTypeSchema.parse)
  const db = useDb()
  assertFacilityInReach(db, user, id)
  return createCareType(db, id, body)
})
