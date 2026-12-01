import { idParams } from '../../../../schemas'
import { listEmergencyContactChanges } from '../../../../services/emergencyContacts'

/** Who changed the employee's emergency contacts when (newest first), for Leitung and Träger on the employee page. */
export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return listEmergencyContactChanges(useDb(), viewer.facilityId, id)
})
