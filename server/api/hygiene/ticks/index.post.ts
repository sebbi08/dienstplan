import { hygieneBackfillSchema } from '../../../schemas'
import { backfillHygieneTick } from '../../../services/hygiene'

/**
 * „Nachtragen“ in the office („Hygieneplan bearbeiten“): ticks a task of the facility after the fact for an employee of
 * the facility, on a day up to today; the tick names the account that entered it.
 */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'hygiene.edit', { facility: 'active' })
  const input = await readValidatedBody(event, hygieneBackfillSchema.parse)
  backfillHygieneTick(useDb(), editor, editor.facilityId, input)
  return { ok: true }
})
