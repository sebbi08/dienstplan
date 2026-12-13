import { checkpointWal } from '../../db/client'
import { idParams } from '../../schemas'
import { deleteEmployeeAccidentAttachment } from '../../services/accidents'
import { attachmentSubject, logAccess } from '../../services/accessLog'

/** Removes an attachment; whoever may change the report (checked by the service). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = attachmentSubject(db, id)
  deleteEmployeeAccidentAttachment(db, accidentActor(event, user), id)
  logAccess(db, user, { action: 'employee.change', subject, detail: 'Unfallanzeige: Anhang gelöscht', objectId: id, always: true })
  checkpointWal(useSqlite())
  return { ok: true }
})
