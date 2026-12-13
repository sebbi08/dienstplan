import { todayIso } from '../../../shared/domain/dates'
import { idParams } from '../../schemas'
import { getChild } from '../../services/children'
import { childSubject, logAccess } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const now = new Date()
  const db = useDb()
  const child = getChild(db, viewer, id, todayIso(now), now)
  // Once per opening (the page reloads the record after each save: the log's dedupe keeps one line).
  logAccess(db, viewer, { action: 'child.open', subject: childSubject(db, id) })
  return child
})
