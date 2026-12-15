import { tabletUnlockSchema } from '../../schemas'
import { logAccess, logPinAttempt, tabletPersonActor } from '../../services/accessLog'
import { openTabletEmergencyContacts } from '../../services/staffEmergencyConsent'
import { endUnlockOfOthers } from '../../services/tabletUnlock'
import { preparePinCheck } from '../../services/terminal'

/**
 * „Notfallkontakte Team“ from the tablet's start page: a person of this facility with their PIN gets the list of the
 * colleagues who consented – without unlocking the tablet (nothing is stored; the child records stay locked).
 */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const { employeeId, pin } = await readValidatedBody(event, tabletUnlockSchema.parse)
  const db = useDb()
  await preparePinCheck(db, employeeId, pin)
  // Success and a wrong or locked PIN go to the Zugriffsprotokoll (logPinAttempt), the list itself as the GET's does.
  const answer = logPinAttempt(db, terminal, employeeId, 'Notfallkontakte Team', () => openTabletEmergencyContacts(db, terminal, employeeId, pin))
  logAccess(db, tabletPersonActor(db, terminal.facilityId, employeeId), { action: 'list.staffList', detail: 'Notfallkontakte der Mitarbeiter (Tablet)' })
  // Someone else used their PIN here: an unlock of the child records left on the start page ends (endUnlockOfOthers).
  endUnlockOfOthers(db, terminal.id, employeeId)
  return answer
})
