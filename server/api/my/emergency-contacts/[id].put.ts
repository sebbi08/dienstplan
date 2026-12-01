import { emergencyContactSchema, idParams } from '../../../schemas'
import { updateMyEmergencyContact } from '../../../services/emergencyContacts'

/** Changes one of the own emergency contacts; anybody else's is 404 (the service checks it is the session's own). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  updateMyEmergencyContact(useDb(), user, id, await readValidatedBody(event, emergencyContactSchema.parse))
  return { ok: true }
})
