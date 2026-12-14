import type { PlanUndoResultDto } from '../../../shared/types/api'
import { idParams } from '../../schemas'
import { removeHelpOut } from '../../services/helpOuts'
import { helpOutEdit, helpOutKey, recordPlanEdit } from '../../services/planUndo'
import { planUndoOwner } from '../../utils/planUndo'

export default defineServiceHandler(async (event): Promise<PlanUndoResultDto & { ok: true }> => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const key = helpOutKey(db, admin.facilityId, id)
  const owner = key ? await planUndoOwner(event, admin) : null
  const { scope, label } = key ? helpOutEdit(db, 'helper_remove', key) : { scope: {}, label: 'cells' as const }
  const { undo } = recordPlanEdit(db, owner, scope, label, tx => removeHelpOut(tx, admin.facilityId, id))
  return { ok: true, ...undo }
})
