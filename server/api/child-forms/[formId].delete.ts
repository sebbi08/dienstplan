import { formIdParams } from '../../schemas'
import { deleteChildForm } from '../../services/childForms'
import { formSubject, logAccess } from '../../services/accessLog'

/** Deletes an observation form (Leitung and Träger; checked by the service). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const db = useDb()
  const subject = formSubject(db, formId)
  deleteChildForm(db, viewer, formId)
  logAccess(db, viewer, { action: 'child.change', subject: subject, detail: 'Bogen gelöscht', objectId: formId, always: true })
  return { ok: true }
})
