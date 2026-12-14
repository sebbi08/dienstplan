import type { PlanUndoResultDto } from '../../../../shared/types/api'
import { entryGroupSchema, idParams } from '../../../schemas'
import { setEntryGroup } from '../../../services/entries'
import { entryScope, recordPlanEdit } from '../../../services/planUndo'
import { planUndoOwner } from '../../../utils/planUndo'

export default defineServiceHandler(async (event): Promise<PlanUndoResultDto & { ok: true }> => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { groupId } = await readValidatedBody(event, entryGroupSchema.parse)
  const db = useDb()
  const { undo } = recordPlanEdit(db, await planUndoOwner(event, admin), entryScope(db, id), 'cells', tx =>
    setEntryGroup(tx, admin, admin.facilityId, id, groupId))
  return { ok: true, ...undo }
})
