import type { PlanUndoResultDto } from '../../../shared/types/api'
import { helpOutSchema } from '../../schemas'
import { addHelpOut } from '../../services/helpOuts'
import { helpOutEdit, recordPlanEdit } from '../../services/planUndo'
import { planUndoOwner } from '../../utils/planUndo'

export default defineServiceHandler(async (event): Promise<PlanUndoResultDto & { id: number }> => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  const body = await readValidatedBody(event, helpOutSchema.parse)
  const db = useDb()
  const { scope, label } = helpOutEdit(db, 'helper_add', body)
  const { result, undo } = recordPlanEdit(db, await planUndoOwner(event, admin), scope, label, tx => addHelpOut(tx, admin.facilityId, body))
  return { id: result, ...undo }
})
