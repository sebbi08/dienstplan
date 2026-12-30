import { idParams } from '../../../schemas'
import { plannedMoveForEdit } from '../../../services/plannedMoves'

/** The child's planned move for the dialog that changes it, with what it takes of the record now. The Träger only, as the move. */
export default defineServiceHandler(async (event) => {
  await requirePermission(event, 'children.moveFacility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return plannedMoveForEdit(useDb(), id)
})
