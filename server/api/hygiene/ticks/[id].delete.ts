import { idParams } from '../../../schemas'
import { undoHygieneTick } from '../../../services/hygiene'

/** Takes a tick back in the office („Hygieneplan bearbeiten“; another facility's is 404); the row stays with who and when. */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'hygiene.edit', { facility: 'active' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  undoHygieneTick(useDb(), editor, editor.facilityId, id)
  return { ok: true }
})
