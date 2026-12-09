import { staffListSchema } from '../../schemas'
import { createStaffList } from '../../services/staffLists'

/** „Neue Liste“ (and „Kopieren“): changing lists needs employees.edit; only columns the person may see (403 otherwise). */
export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.edit')
  const body = await readValidatedBody(event, staffListSchema.parse)
  return { id: createStaffList(useDb(), viewer.facilityId, viewer, body) }
})
