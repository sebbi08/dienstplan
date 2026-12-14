import type { PlanUndoResultDto } from '../../../shared/types/api'
import { dateParams, dayNoteSchema } from '../../schemas'
import { setDayNote } from '../../services/entries'
import { recordPlanEdit } from '../../services/planUndo'
import { planUndoOwner } from '../../utils/planUndo'

export default defineServiceHandler(async (event): Promise<PlanUndoResultDto & { ok: true }> => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  const { date } = await getValidatedRouterParams(event, dateParams.parse)
  const body = await readValidatedBody(event, dayNoteSchema.parse)
  const { undo } = recordPlanEdit(useDb(), await planUndoOwner(event, admin), { notes: [date] }, { kind: 'note', field: body.field, date }, db =>
    setDayNote(db, admin, admin.facilityId, date, body.field, body.value))
  return { ok: true, ...undo }
})
