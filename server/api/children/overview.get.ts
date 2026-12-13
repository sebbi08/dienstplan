import { todayIso } from '../../../shared/domain/dates'
import { childrenOverview } from '../../services/children'
import { logAccess } from '../../services/accessLog'

/** The values of the Excel-like overview tables for the active children the viewer sees, in the order of the list. */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const db = useDb()
  const result = childrenOverview(db, viewer, todayIso())
  const print = getQuery(event).print === '1'
  logAccess(db, viewer, { action: 'list.childrenOverview', subject: undefined, detail: print ? 'Ausdruck' : '', always: print })
  return result
})
