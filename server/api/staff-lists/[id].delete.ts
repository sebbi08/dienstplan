import { idParams } from '../../schemas'
import { deleteStaffList } from '../../services/staffLists'

export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  deleteStaffList(useDb(), viewer.facilityId, id)
  return { ok: true }
})
