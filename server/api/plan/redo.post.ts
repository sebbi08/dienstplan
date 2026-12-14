import type { PlanUndoStepDto } from '../../../shared/types/api'
import { planUndoSchema } from '../../schemas'
import { replayPlanSteps } from '../../services/planUndo'
import { planUndoOrigin } from '../../utils/planUndo'

/**
 * „Wiederholen“ in the Dienstplan: the user's own steps (made in this facility from the same place, at the tablet in the
 * same editing unlock), all or none (see replayPlanSteps; 409 undo_conflict when the cells changed since).
 */
export default defineServiceHandler(async (event): Promise<{ ok: true; steps: PlanUndoStepDto[] }> => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  const { ids } = await readValidatedBody(event, planUndoSchema.parse)
  return { ok: true, steps: replayPlanSteps(useDb(), admin, await planUndoOrigin(event), ids, 'redo') }
})
