import { childFacilitySchema, idParams } from '../../../schemas'
import { moveActorOf, moveChildToFacility } from '../../../services/childMoves'
import { childSubject, facilityName, logAccess } from '../../../services/accessLog'

/**
 * The Träger moves a child to another facility (the id names the child, wherever it is now): the old record stays there
 * as a child who left, the new facility gets a new record with what is ticked (`selection`, left out = everything), in the
 * chosen group if any. For a later day: planned-move.put.ts.
 * Answers the new record's id.
 */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'children.moveFacility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { facilityId, selection, groupId } = await readValidatedBody(event, childFacilitySchema.parse)
  const db = useDb()
  const subject = childSubject(db, id)
  const childId = moveChildToFacility(db, id, facilityId, new Date(), { selection, groupId, movedBy: moveActorOf(db, user) })
  logAccess(db, user, { action: 'child.move', subject, objectId: childId, detail: `nach ${facilityName(db, facilityId)}` })
  return { ok: true, childId }
})
