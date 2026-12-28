import { facilityItemParams } from '../../../../schemas'
import { deleteCareType } from '../../../../services/careTypes'
import { assertFacilityInReach } from '../../../../services/facilities'

/** Deletes a Betreuungsform of a facility no child has (409 care_type_in_use); who may: as the list. */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'settings.facility', { facility: 'none' })
  const { id, itemId } = await getValidatedRouterParams(event, facilityItemParams.parse)
  const db = useDb()
  assertFacilityInReach(db, user, id)
  deleteCareType(db, id, itemId)
  return { ok: true }
})
