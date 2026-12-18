import { hygieneTaskSchema, idParams } from '../../../schemas'
import { updateHygieneTask } from '../../../services/hygiene'

/** Changes a task's text and Häufigkeit or moves it to another Bereich; the ticks keep the text they were made with. */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'hygiene.edit', { facility: 'active' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, hygieneTaskSchema.parse)
  updateHygieneTask(useDb(), editor.facilityId, id, body)
  return { ok: true }
})
