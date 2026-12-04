import { childMovePreviewQuery, idParams } from '../../../schemas'
import { childMovePreview } from '../../../services/childMoves'

/**
 * The preview of „In andere Einrichtung verschieben“ for the target facility (`?facilityId=`): what can be ticked and
 * what happens anyway. The Träger only, as the move itself (never at the tablet).
 */
export default defineServiceHandler(async (event) => {
  await requirePermission(event, 'children.moveFacility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { facilityId } = await getValidatedQuery(event, childMovePreviewQuery.parse)
  return childMovePreview(useDb(), id, facilityId)
})
