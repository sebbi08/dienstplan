import { hygieneAreaSchema } from '../../../schemas'
import { createHygieneArea } from '../../../services/hygiene'

/** A new Bereich at the end of the active facility's plan. */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'hygiene.edit', { facility: 'active' })
  const body = await readValidatedBody(event, hygieneAreaSchema.parse)
  return { id: createHygieneArea(useDb(), editor.facilityId, body) }
})
