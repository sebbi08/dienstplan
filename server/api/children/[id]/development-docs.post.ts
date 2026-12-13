import { idParams } from '../../../schemas'
import { markDocDone } from '../../../services/reminders'
import { childSubject, logAccess } from '../../../services/accessLog'

/** Marks the child's development documentation done today; the service checks the group right. */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.attendance')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const created = markDocDone(db, viewer, id)
  logAccess(db, viewer, { action: 'child.change', subject: childSubject(db, id), detail: 'Entwicklungsdokumentation', objectId: created })
  return { id: created }
})
