import { checkpointWal } from '../../db/client'
import { idParams } from '../../schemas'
import { deleteChildAccidentAttachment } from '../../services/accidents'
import { attachmentSubject, logAccess } from '../../services/accessLog'

/** Removes an attachment; whoever may change the report (checked by the service). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.attendance')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = attachmentSubject(db, id)
  deleteChildAccidentAttachment(db, viewer, id)
  logAccess(db, viewer, { action: 'child.change', subject: subject, detail: 'Unfallbericht: Anhang gelöscht', objectId: id, always: true })
  checkpointWal(useSqlite())
  return { ok: true }
})
