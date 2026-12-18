import { hygieneAreaSchema, idParams } from '../../../schemas'
import { renameHygieneArea } from '../../../services/hygiene'

/** Renames a Bereich (another facility's or a removed one is 404). */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'hygiene.edit', { facility: 'active' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, hygieneAreaSchema.parse)
  renameHygieneArea(useDb(), editor.facilityId, id, body)
  return { ok: true }
})
