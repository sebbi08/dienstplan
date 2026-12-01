import { emergencyContactSchema } from '../../schemas'
import { addMyEmergencyContact } from '../../services/emergencyContacts'

/** A new own emergency contact at the end of the list; the employee follows from the session alone (never the tablet). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readValidatedBody(event, emergencyContactSchema.parse)
  return { id: addMyEmergencyContact(useDb(), user, body) }
})
