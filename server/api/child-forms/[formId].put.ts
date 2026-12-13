import { childFormSaveSchema, formIdParams } from '../../schemas'
import { saveChildForm } from '../../services/childForms'
import { formSubject, logAccess } from '../../services/accessLog'

/** Saves header and answers of an observation form; the service checks the edit right on this form. */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const body = await readValidatedBody(event, childFormSaveSchema.parse)
  const db = useDb()
  const saved = saveChildForm(db, viewer, formId, body)
  logAccess(db, viewer, { action: 'child.change', subject: formSubject(db, formId), detail: 'Bogen', objectId: formId })
  return saved
})
