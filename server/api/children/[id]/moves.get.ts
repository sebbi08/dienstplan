import type { ChildMovesResponse } from '../../../../shared/domain/childMoves'
import { todayIso } from '../../../../shared/domain/dates'
import { idParams } from '../../../schemas'
import { childMovesOf } from '../../../services/childMoves'

/**
 * „Verschiebe-Protokoll“ of a record (its moves to or from another facility), also for its printout (with the reader's
 * name for the footer). Whoever reads the record with the own account in the office: the guard refuses the tablet; the
 * service reads the record as the record page does (an archived one only with children.manage).
 */
export default defineServiceHandler(async (event): Promise<ChildMovesResponse> => {
  const viewer = await requireChildPermission(event, 'children.view', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return { moves: childMovesOf(useDb(), viewer, id, todayIso()), viewerName: viewer.name }
})
