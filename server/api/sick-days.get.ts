import { yearQuery } from '../schemas'
import { getSickYear } from '../services/calendar'
import { logAccess } from '../services/accessLog'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const { year } = await getValidatedQuery(event, yearQuery.parse)
  const db = useDb()
  const rows = getSickYear(db, admin.facilityId, year)
  // The print page asks with print=1: a print, written every time.
  const print = getQuery(event).print === '1'
  logAccess(db, admin, { action: 'list.sickDays', detail: print ? `${year}, Ausdruck` : String(year), always: print })
  return rows
})
