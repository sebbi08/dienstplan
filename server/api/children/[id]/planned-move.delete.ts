import { todayIso } from '../../../../shared/domain/dates'
import { idParams, plannedMoveDeleteQuery } from '../../../schemas'
import { childSubject, logAccess } from '../../../services/accessLog'
import { dismissEndedMove, removePlannedMove } from '../../../services/plannedMoves'

/**
 * The Träger deletes the child's planned move; the child stays in its facility. `?ended=true` („Erledigt“ in
 * „Erinnerungen“) removes only the notice of one that a leaving ended, never a plan made since.
 */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'children.moveFacility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { ended } = await getValidatedQuery(event, plannedMoveDeleteQuery.parse)
  const db = useDb()
  if (ended) dismissEndedMove(db, id)
  else removePlannedMove(db, id, todayIso())
  const detail = ended ? 'Hinweis „Geplantes Verschieben aufgehoben“ erledigt' : 'Geplantes Verschieben gelöscht'
  logAccess(db, user, { action: 'child.change', subject: childSubject(db, id), detail, always: true })
  return { ok: true }
})
