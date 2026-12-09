import { markSignReturnsSeen } from '../../services/signRequests'

/**
 * Mitarbeitende → Unterschriften was opened: what came back (signed, declined) until now counts as seen – for the own
 * account only (users.sign_returns_seen_at), never for the other senders.
 */
export default defineServiceHandler(async (event) => {
  const sender = await requirePermission(event, 'signRequests.manage', { facility: 'active' })
  markSignReturnsSeen(useDb(), await withHomeGroup(event, sender))
  return { ok: true }
})
