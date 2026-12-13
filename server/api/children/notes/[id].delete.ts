import { idParams } from '../../../schemas'
import { deleteNote } from '../../../services/childNotes'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** Deletes a note: its author, Leitung and Träger (checked by the service). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.attendance')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'childNote', id)
  deleteNote(db, viewer, id)
  logAccess(db, viewer, { action: 'child.change', subject: subject, detail: 'Notiz gelöscht', objectId: id, always: true })
  return { ok: true }
})
