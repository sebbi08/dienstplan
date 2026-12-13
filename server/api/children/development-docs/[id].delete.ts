import { idParams } from '../../../schemas'
import { undoDocDone } from '../../../services/reminders'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** Takes an „Erledigt“ of the development documentation back (staff on its day, Leitung and Träger any time). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.attendance')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'developmentDoc', id)
  undoDocDone(db, viewer, id)
  logAccess(db, viewer, { action: 'child.change', subject: subject, detail: 'Entwicklungsdokumentation gelöscht', objectId: id, always: true })
  return { ok: true }
})
