import { staffListSchema } from '../../schemas'
import { createStaffList } from '../../services/staffLists'

/** „Neue Liste“ (and „Kopieren“): only columns the person may see in the personnel file (403 otherwise). */
export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.view')
  const body = await readValidatedBody(event, staffListSchema.parse)
  return { id: createStaffList(useDb(), viewer.facilityId, viewer, body) }
})
