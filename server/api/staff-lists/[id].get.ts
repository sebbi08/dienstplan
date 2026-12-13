import { todayIso } from '../../../shared/domain/dates'
import { idParams } from '../../schemas'
import { viewStaffList } from '../../services/staffLists'
import { logAccess } from '../../services/accessLog'

/** A list opened (also its printout): the definition and today's data, only the columns the viewer may see filled. */
export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const result = viewStaffList(db, viewer.facilityId, viewer, id, todayIso())
  const print = getQuery(event).print === '1'
  logAccess(db, viewer, { action: 'list.staffList', subject: undefined, detail: print ? `„${result.list.name}“, Ausdruck` : `„${result.list.name}“`, objectId: id, always: print })
  return result
})
