import type { ApplyEntriesResultDto, PlanUndoResultDto } from '../../../shared/types/api'
import { applyEntriesSchema } from '../../schemas'
import { applyToCells } from '../../services/entries'
import { recordPlanEdit } from '../../services/planUndo'
import { planUndoOwner } from '../../utils/planUndo'

/**
 * Writes into the selected plan cells; says whether „Krank melden“ left days alone that were already „abwesend“. From
 * the plan page also the step for „Rückgängig“ (planUndo.ts).
 */
export default defineServiceHandler(async (event): Promise<ApplyEntriesResultDto & PlanUndoResultDto & { ok: true }> => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  const body = await readValidatedBody(event, applyEntriesSchema.parse)
  const { result, undo } = recordPlanEdit(useDb(), await planUndoOwner(event, admin), { cells: body.cells }, 'cells', db =>
    applyToCells(db, admin, admin.facilityId, body.cells, body.mode, body.entry, { dutiesOfGroup: body.groupId ?? null }))
  return { ok: true, ...result, ...undo }
})
