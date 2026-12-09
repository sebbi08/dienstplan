import { signReturnsSeenSchema } from '../../schemas'
import { markSignReturnsSeen } from '../../services/signRequests'

/**
 * Mitarbeitende → Unterschriften was opened: what came back (signed, declined) until `seenAt` – the `listedAt` of the list
 * shown, never later than now – counts as seen, for the own account only (users.sign_returns_seen_at), never for the
 * other senders.
 */
export default defineServiceHandler(async (event) => {
  const sender = await requirePermission(event, 'signRequests.manage', { facility: 'active' })
  const { seenAt } = await readValidatedBody(event, signReturnsSeenSchema.parse)
  markSignReturnsSeen(useDb(), await withHomeGroup(event, sender), new Date(seenAt))
  return { ok: true }
})
