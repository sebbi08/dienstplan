import { childNoteSchema, idParams } from '../../../schemas'
import { addNote } from '../../../services/childNotes'
import { childSubject, logAccess } from '../../../services/accessLog'

/** Enters a note in the child's record: whoever keeps the child's attendance (the service checks the child and the group). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.attendance')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, childNoteSchema.parse)
  const db = useDb()
  const created = addNote(db, viewer, id, body)
  logAccess(db, viewer, { action: 'child.change', subject: childSubject(db, id), detail: 'Notizen', objectId: created })
  return { id: created }
})
