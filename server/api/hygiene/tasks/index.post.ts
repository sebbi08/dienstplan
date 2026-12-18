import { hygieneTaskSchema } from '../../../schemas'
import { createHygieneTask } from '../../../services/hygiene'

/** A new task at the end of its Bereich. */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'hygiene.edit', { facility: 'active' })
  const body = await readValidatedBody(event, hygieneTaskSchema.parse)
  return { id: createHygieneTask(useDb(), editor.facilityId, body) }
})
