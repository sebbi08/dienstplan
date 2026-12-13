import { yearQuery } from '../../schemas'
import { listAccidentOverview } from '../../services/accidents'
import { logAccess } from '../../services/accessLog'

/**
 * „Unfälle“: the active facility's accident reports dated in the year (Leitung/Träger). Children's reports follow the
 * account's view of the child records (group scope, archive); without children.ownAccount only the employees' are listed.
 */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'accidents.manage')
  const { year } = await getValidatedQuery(event, yearQuery.parse)
  const db = useDb()
  const list = listAccidentOverview(db, actor, actor.facilityId, accidentChildViewer(actor), year)
  // The print page asks with print=1: a print, written every time.
  const print = getQuery(event).print === '1'
  logAccess(db, actor, { action: 'list.accidentBook', detail: print ? `${year}, Ausdruck` : String(year), always: print })
  return list
})
