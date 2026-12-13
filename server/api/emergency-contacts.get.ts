import { todayIso } from '../../shared/domain/dates'
import { listAllEmergencyContacts } from '../services/emergencyContacts'
import { logAccess } from '../services/accessLog'

/** The print list „Notfallkontakte aller Mitarbeiter“ of the facility (Leitung and Träger). */
export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.view')
  const db = useDb()
  const result = listAllEmergencyContacts(db, viewer.facilityId, todayIso())
  logAccess(db, viewer, { action: 'list.staffList', subject: undefined, detail: 'Notfallkontakte aller Mitarbeiter, Ausdruck', always: true })
  return result
})
