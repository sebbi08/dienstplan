import { tabletUnlockSchema } from '../../../schemas'
import { unlockForSigning } from '../../../services/signUnlock'
import { endUnlockOfOthers } from '../../../services/tabletUnlock'

/** „Zu unterschreiben“: a person of the tablet's list with their PIN; a short sign-only unlock (no child records). */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const { employeeId, pin } = await readValidatedBody(event, tabletUnlockSchema.parse)
  const token = unlockForSigning(useDb(), terminal, employeeId, pin)
  // Someone else signs now: an unlock of the child records left on the start page ends (endUnlockOfOthers).
  endUnlockOfOthers(useDb(), terminal.id, employeeId)
  // Only the token goes into the session's server-only part; the row in the database is what counts.
  await storeSignUnlockToken(event, token)
  return { ok: true }
})
