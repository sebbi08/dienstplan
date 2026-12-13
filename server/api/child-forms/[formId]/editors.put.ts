import { childFormEditorsSchema, formIdParams } from '../../../schemas'
import { setChildFormEditors } from '../../../services/childForms'
import { formSubject, logAccess } from '../../../services/accessLog'

/** „Mitarbeiter freischalten“: sets the employees unlocked for the form (Leitung and Träger; checked by the service). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const { employeeIds } = await readValidatedBody(event, childFormEditorsSchema.parse)
  const db = useDb()
  const saved = setChildFormEditors(db, viewer, formId, employeeIds)
  logAccess(db, viewer, { action: 'child.change', subject: formSubject(db, formId), detail: 'Bogen: Freischaltung', objectId: formId })
  return saved
})
