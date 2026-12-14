import type { PlanUndoResultDto, WeekTemplateApplyResult } from '../../../../shared/types/api'
import { idParams, weekTemplateApplySchema } from '../../../schemas'
import { recordPlanEdit, weekTemplateEdit } from '../../../services/planUndo'
import { applyWeekTemplate } from '../../../services/weekTemplates'
import { planUndoOwner } from '../../../utils/planUndo'

/**
 * „Vorlage einsetzen“ in the plan's week row: „Nur leere Felder füllen“ (default) or „Dienste ersetzen“. From the plan
 * page also the step for „Rückgängig“ (the week's cells, Info fields, mark and use).
 */
export default defineServiceHandler(async (event): Promise<WeekTemplateApplyResult & PlanUndoResultDto> => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { weekStart, mode } = await readValidatedBody(event, weekTemplateApplySchema.parse)
  const db = useDb()
  const { scope, label } = weekTemplateEdit(db, admin.facilityId, id, weekStart)
  const { result, undo } = recordPlanEdit(db, await planUndoOwner(event, admin), scope, label, tx =>
    applyWeekTemplate(tx, admin, admin.facilityId, id, weekStart, mode))
  return { ...result, ...undo }
})
