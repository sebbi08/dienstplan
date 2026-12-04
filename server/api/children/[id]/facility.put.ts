import { childFacilitySchema, idParams } from '../../../schemas'
import { moveActorOf, moveChildToFacility } from '../../../services/childMoves'

/**
 * The Träger moves a child to another facility (the id names the child, wherever it is now): the old record stays there
 * as a child who left, the new facility gets a new record with what is ticked (`selection`, left out = everything).
 * Answers the new record's id.
 */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'children.moveFacility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { facilityId, selection } = await readValidatedBody(event, childFacilitySchema.parse)
  const db = useDb()
  const childId = moveChildToFacility(db, id, facilityId, new Date(), { selection, movedBy: moveActorOf(db, user) })
  return { ok: true, childId }
})
