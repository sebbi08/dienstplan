import type { PlanUndoResultDto } from '../../../shared/types/api'
import { entryTimesSchema, idParams } from '../../schemas'
import { updateEntryTimes } from '../../services/entries'
import { entryScope, recordPlanEdit } from '../../services/planUndo'
import { planUndoOwner } from '../../utils/planUndo'

export default defineServiceHandler(async (event): Promise<PlanUndoResultDto & { ok: true }> => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const change = await readValidatedBody(event, entryTimesSchema.parse)
  const db = useDb()
  const { undo } = recordPlanEdit(db, await planUndoOwner(event, admin), entryScope(db, id), 'cells', tx =>
    updateEntryTimes(tx, admin, admin.facilityId, id, change))
  return { ok: true, ...undo }
})
