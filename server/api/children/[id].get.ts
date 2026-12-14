import { todayIso } from '../../../shared/domain/dates'
import { idParams } from '../../schemas'
import { getChild } from '../../services/children'
import { confidentialNotesRead } from '../../services/childNotes'
import { childSubject, logAccess } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const now = new Date()
  const db = useDb()
  const today = todayIso(now)
  const child = getChild(db, viewer, id, today, now)
  // Once per opening (the page reloads the record after each save: the log's dedupe keeps one line).
  const subject = childSubject(db, id)
  logAccess(db, viewer, { action: 'child.open', subject })
  // Each confidential note of someone else the record shows, as opening a confidential document (never its text).
  for (const noteId of confidentialNotesRead(db, viewer, child.notes)) {
    logAccess(db, viewer, { action: 'child.note', subject, objectId: noteId, detail: 'vertraulich' })
  }
  return child
})
