import { tabletUnlockSchema } from '../../../schemas'
import { logPinAttempt } from '../../../services/accessLog'
import { unlockForSigning } from '../../../services/signUnlock'
import { endUnlockOfOthers } from '../../../services/tabletUnlock'
import { preparePinCheck } from '../../../services/terminal'

/** „Zu unterschreiben“: a person of the tablet's list with their PIN; a short sign-only unlock (no child records). */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const { employeeId, pin } = await readValidatedBody(event, tabletUnlockSchema.parse)
  const db = useDb()
  await preparePinCheck(db, employeeId, pin)
  const token = logPinAttempt(db, terminal, employeeId, 'Zu unterschreiben', () => unlockForSigning(db, terminal, employeeId, pin))
  // Someone else signs now: an unlock of the child records left on the start page ends (endUnlockOfOthers).
  endUnlockOfOthers(db, terminal.id, employeeId)
  // Only the token goes into the session's server-only part; the row in the database is what counts.
  await storeSignUnlockToken(event, token)
  return { ok: true }
})
