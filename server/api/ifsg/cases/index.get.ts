import { yearQuery } from '../../../schemas'
import { listIfsgCases } from '../../../services/ifsg'
import { logAccess } from '../../../services/accessLog'

/** „§ 34 IfSG“: the facility's cases entered in the year, with the child's name (Leitung and Träger). */
export default defineServiceHandler(async (event) => {
  const manager = await requireChildPermission(event, 'children.manage')
  const { year } = await getValidatedQuery(event, yearQuery.parse)
  const db = useDb()
  const cases = listIfsgCases(db, manager, year)
  const print = getQuery(event).print === '1'
  logAccess(db, manager, { action: 'child.ifsg', detail: print ? `Liste ${year}, Ausdruck` : `Liste ${year}`, always: print })
  return cases
})
