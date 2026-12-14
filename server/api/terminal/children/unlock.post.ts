import { tabletUnlockSchema } from '../../../schemas'
import { logPinAttempt } from '../../../services/accessLog'
import { unlockChildren } from '../../../services/tabletUnlock'
import { preparePinCheck } from '../../../services/terminal'

export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const { employeeId, pin } = await readValidatedBody(event, tabletUnlockSchema.parse)
  const db = useDb()
  await preparePinCheck(db, employeeId, pin)
  // Success and a wrong or locked PIN go to the Zugriffsprotokoll (logPinAttempt).
  const { token, status } = logPinAttempt(db, terminal, employeeId, 'Kinder', () => unlockChildren(db, terminal, employeeId, pin))
  // Only the token goes into the session's server-only part; the row in the database is what counts.
  await storeChildUnlockToken(event, token)
  return status
})
