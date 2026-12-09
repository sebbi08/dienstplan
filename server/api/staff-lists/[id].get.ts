import { todayIso } from '../../../shared/domain/dates'
import { idParams } from '../../schemas'
import { viewStaffList } from '../../services/staffLists'

/** A list opened (also its printout): the definition and today's data, only the columns the viewer may see filled. */
export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return viewStaffList(useDb(), viewer.facilityId, viewer, id, todayIso())
})
