import { lockTabletHygiene } from '../../../services/hygiene'

/** Closes the tablet's „Hygieneplan“ (Schließen, Start, 2 minutes without a touch): the next person needs their PIN. */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const token = await hygieneSession(event)
  if (!token) return { ok: true }
  // The row goes: a stale copy of the session (written by a request running at the same time) cannot reopen it.
  lockTabletHygiene(useDb(), terminal, token)
  await storeHygieneSession(event, false)
  return { ok: true }
})
