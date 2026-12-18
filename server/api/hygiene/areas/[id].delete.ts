import { idParams } from '../../../schemas'
import { archiveHygieneArea } from '../../../services/hygiene'

/** Removes a Bereich with its tasks from the plan (archived: what was ticked stays in the old months). */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'hygiene.edit', { facility: 'active' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  archiveHygieneArea(useDb(), editor.facilityId, id)
  return { ok: true }
})
