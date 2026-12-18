import { idParams, moveSchema } from '../../../../schemas'
import { moveHygieneTask } from '../../../../services/hygiene'

/** One place up or down among the tasks of its Bereich. */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'hygiene.edit', { facility: 'active' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { direction } = await readValidatedBody(event, moveSchema.parse)
  moveHygieneTask(useDb(), editor.facilityId, id, direction)
  return { ok: true }
})
