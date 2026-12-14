import type { DayTemplateApplyResult, PlanUndoResultDto } from '../../../../shared/types/api'
import { dayTemplateApplySchema, idParams } from '../../../schemas'
import { dayTemplateEdit, recordPlanEdit } from '../../../services/planUndo'
import { applyDayTemplate } from '../../../services/weekTemplates'
import { planUndoOwner } from '../../../utils/planUndo'

/** „Tagesvorlage einsetzen“ in the plan's day overview (as „Vorlage einsetzen“ for a week, also for „Rückgängig“). */
export default defineServiceHandler(async (event): Promise<DayTemplateApplyResult & PlanUndoResultDto> => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { date, mode } = await readValidatedBody(event, dayTemplateApplySchema.parse)
  const db = useDb()
  // The owner first: the template's people are then read right before the edit (no await between, nothing else writes).
  const owner = await planUndoOwner(event, admin)
  const { scope, label } = dayTemplateEdit(db, admin.facilityId, id, date)
  const { result, undo } = recordPlanEdit(db, owner, scope, label, tx =>
    applyDayTemplate(tx, admin, admin.facilityId, id, date, mode))
  return { ...result, ...undo }
})
