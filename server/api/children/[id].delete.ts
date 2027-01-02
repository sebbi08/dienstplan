import { todayIso } from '../../../shared/domain/dates'
import { checkpointWal } from '../../db/client'
import { idParams } from '../../schemas'
import { deleteChildRecord } from '../../services/children'
import { childSubject, logAccess } from '../../services/accessLog'
import { lostMoveDetail, plannedMoveTargets } from '../../services/plannedMoveRows'

export default defineServiceHandler(async (event) => {
  const manager = await requireChildPermission(event, 'children.manage')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  // An archived record only the Träger deletes (spec Löschübersicht §1).
  const db = useDb()
  const subject = childSubject(db, id)
  const plannedMove = plannedMoveTargets(db).get(id)
  deleteChildRecord(db, manager, manager.facilityId, id, todayIso())
  logAccess(db, manager, { action: 'child.delete', subject, ...(plannedMove && { detail: lostMoveDetail(plannedMove) }) })
  checkpointWal(useSqlite())
  return { ok: true }
})
