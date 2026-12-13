import { childNoteSchema, idParams } from '../../../schemas'
import { updateNote } from '../../../services/childNotes'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** Changes a note: its author, Leitung and Träger (checked by the service). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.attendance')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, childNoteSchema.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'childNote', id)
  updateNote(db, viewer, id, body)
  logAccess(db, viewer, { action: 'child.change', subject: subject, detail: 'Notizen', objectId: id })
  return { ok: true }
})
