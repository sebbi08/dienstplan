import { checkpointWal } from '../../db/client'
import { formIdParams } from '../../schemas'
import { deleteEmployeeAccident } from '../../services/accidents'
import { formSubject, logAccess } from '../../services/accessLog'

/** Deletes an accident report with its attachments (Leitung/Träger only; the employee never). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const db = useDb()
  const subject = formSubject(db, formId)
  deleteEmployeeAccident(db, accidentActor(event, user), formId)
  logAccess(db, user, { action: 'employee.change', subject, detail: 'Unfallanzeige gelöscht', objectId: formId, always: true })
  checkpointWal(useSqlite())
  return { ok: true }
})
