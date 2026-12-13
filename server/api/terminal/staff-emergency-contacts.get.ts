import { listTabletEmergencyContacts } from '../../services/staffEmergencyConsent'
import { logAccess } from '../../services/accessLog'
import { tabletChildViewer } from '../../services/tabletUnlock'

/** The emergency contacts of the colleagues who consented, for the unlocked tablet only (403 tablet_locked otherwise). */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const db = useDb()
  const token = await childUnlockToken(event)
  const contacts = listTabletEmergencyContacts(db, terminal, token)
  // The person who unlocked the tablet (the list just checked the unlock; this read does not count as use again).
  logAccess(db, tabletChildViewer(db, terminal, token, new Date(), false), { action: 'list.staffList', detail: 'Notfallkontakte der Mitarbeiter (Tablet)' })
  return contacts
})
