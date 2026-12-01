import { listMyEmergencyContacts } from '../../services/emergencyContacts'

/** The own emergency contacts with all fields, to keep them oneself; the employee follows from the session alone. */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  return listMyEmergencyContacts(useDb(), user)
})
