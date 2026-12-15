import { tabletUnlockSchema } from '../../schemas'
import { logPinAttempt } from '../../services/accessLog'
import { openTabletEmergencyContacts } from '../../services/staffEmergencyConsent'
import { endUnlockOfOthers } from '../../services/tabletUnlock'
import { preparePinCheck } from '../../services/terminal'

/**
 * „Notfallkontakte Team“ from the tablet's start page: a person on the tablet's list with their PIN gets the list of the
 * colleagues who consented – without unlocking the tablet (nothing is stored; the child records stay locked).
 */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const { employeeId, pin } = await readValidatedBody(event, tabletUnlockSchema.parse)
  const db = useDb()
  await preparePinCheck(db, employeeId, pin)
  // A wrong or locked PIN goes to the Zugriffsprotokoll as for unlocking (logPinAttempt); a right one as the opening of
  // the list by the person, every time (nothing is unlocked, so no „aufgeschlossen“).
  const answer = logPinAttempt(db, terminal, employeeId, 'Notfallkontakte Team', () => openTabletEmergencyContacts(db, terminal, employeeId, pin),
    new Date(), { action: 'list.staffList', detail: 'Notfallkontakte Team geöffnet (Name und PIN)', always: true })
  // Someone else used their PIN here: an unlock of the child records left on the start page ends (endUnlockOfOthers).
  endUnlockOfOthers(db, terminal.id, employeeId)
  return answer
})
