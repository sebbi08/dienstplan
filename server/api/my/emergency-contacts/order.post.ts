import { contactOrderSchema } from '../../../schemas'
import { reorderMyEmergencyContacts } from '../../../services/emergencyContacts'

/** Puts the own emergency contacts in a new call order (exactly the own contacts); the employee follows from the session. */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readValidatedBody(event, contactOrderSchema.parse)
  reorderMyEmergencyContacts(useDb(), user, body.ids)
  return { ok: true }
})
