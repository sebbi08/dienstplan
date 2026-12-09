import { idParams, staffListSchema } from '../../schemas'
import { updateStaffList } from '../../services/staffLists'

/** „Bearbeiten“ (employees.edit): columns the person may not see may stay where they are, never be added (403). */
export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, staffListSchema.parse)
  updateStaffList(useDb(), viewer.facilityId, viewer, id, body)
  return { ok: true }
})
