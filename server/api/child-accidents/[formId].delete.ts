import { checkpointWal } from '../../db/client'
import { formIdParams } from '../../schemas'
import { deleteChildAccident } from '../../services/accidents'
import { formSubject, logAccess } from '../../services/accessLog'

/** Deletes an accident report with its attachments (Leitung and Träger only). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'accidents.manage')
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const db = useDb()
  const subject = formSubject(db, formId)
  deleteChildAccident(db, viewer, formId)
  logAccess(db, viewer, { action: 'child.change', subject: subject, detail: 'Unfallbericht gelöscht', objectId: formId, always: true })
  checkpointWal(useSqlite())
  return { ok: true }
})
