import { tabletUnlockSchema } from '../../../schemas'
import { logPinAttempt } from '../../../services/accessLog'
import { openTabletHygiene } from '../../../services/hygiene'
import { endUnlockOfOthers } from '../../../services/tabletUnlock'
import { preparePinCheck } from '../../../services/terminal'

/**
 * „Hygieneplan“ from the tablet's start page: a person on the tablet's list with their PIN gets the plan to tick tasks –
 * without unlocking the tablet (the child records stay locked). The session keeps the token of the open plan (a
 * hygiene_sessions row: who and since when), for the ticks that follow.
 */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const { employeeId, pin } = await readValidatedBody(event, tabletUnlockSchema.parse)
  const db = useDb()
  await preparePinCheck(db, employeeId, pin)
  const now = new Date()
  // A wrong or locked PIN goes to the Zugriffsprotokoll as for unlocking (logPinAttempt); a right one as the opening,
  // every time (nothing is unlocked, so no „aufgeschlossen“). The ticks themselves are not logged.
  const { token, plan } = logPinAttempt(db, terminal, employeeId, 'Hygieneplan', () => openTabletHygiene(db, terminal, employeeId, pin, now), now,
    { action: 'access.tabletOpen', detail: 'Hygieneplan geöffnet (Name und PIN)', always: true })
  // Someone else used their PIN here: an unlock of the child records left on the start page ends (endUnlockOfOthers).
  endUnlockOfOthers(db, terminal.id, employeeId)
  await storeHygieneSession(event, token)
  return plan
})
