import { idParams } from '../../../schemas'
import { childSubject, logAccess } from '../../../services/accessLog'
import { removePlannedMove } from '../../../services/plannedMoves'

/** The Träger deletes the child's planned move; the child stays in its facility. */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'children.moveFacility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  removePlannedMove(db, id)
  logAccess(db, user, { action: 'child.change', subject: childSubject(db, id), detail: 'Geplantes Verschieben gelöscht', always: true })
  return { ok: true }
})
