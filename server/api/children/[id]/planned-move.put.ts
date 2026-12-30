import { todayIso } from '../../../../shared/domain/dates'
import { idParams, plannedMoveSchema } from '../../../schemas'
import { childSubject, facilityName, logAccess } from '../../../services/accessLog'
import { ageLimitCells, ageLimitWarnings } from '../../../services/ageLimits'
import { capacityCells, capacityWarnings } from '../../../services/capacityWarnings'
import { moveActorOf } from '../../../services/childMoves'
import { savePlannedMove } from '../../../services/plannedMoves'

/**
 * The Träger plans the move of a child to another facility for a later day („Verschieben am …“), or changes the planned
 * one; today's move is facility.put.ts. `capacityWarnings` and `ageLimitWarnings` name what it takes over in the new
 * facility (it never blocks).
 */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'children.moveFacility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, plannedMoveSchema.parse)
  const db = useDb()
  const now = new Date()
  const today = todayIso(now)
  const before = capacityCells(db, body.facilityId, id, today)
  const ageBefore = ageLimitCells(db, body.facilityId, id, today)
  const isNew = savePlannedMove(db, id, body, moveActorOf(db, user), now)
  const day = body.date.split('-').reverse().join('.')
  logAccess(db, user, {
    action: 'child.change', subject: childSubject(db, id), always: true,
    detail: `Verschieben ${isNew ? 'geplant' : 'geändert'}: am ${day} nach ${facilityName(db, body.facilityId)}`,
  }, now)
  return {
    ok: true,
    capacityWarnings: capacityWarnings(db, user, body.facilityId, id, before, today),
    ageLimitWarnings: ageLimitWarnings(db, user, body.facilityId, id, ageBefore, today),
  }
})
