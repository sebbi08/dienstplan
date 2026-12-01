import { idParams } from '../../../schemas'
import { deleteMyEmergencyContact } from '../../../services/emergencyContacts'

/** Deletes one of the own emergency contacts; anybody else's is 404 (the service checks it is the session's own). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  deleteMyEmergencyContact(useDb(), user, id)
  return { ok: true }
})
