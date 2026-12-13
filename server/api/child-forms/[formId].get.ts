import { formIdParams } from '../../schemas'
import { getChildForm } from '../../services/childForms'
import { formSubject, logAccess } from '../../services/accessLog'

/** One observation form with content, answers, the viewer's right and the printout's header. */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const db = useDb()
  const form = getChildForm(db, viewer, formId)
  logAccess(db, viewer, { action: 'child.form', subject: formSubject(db, formId), objectId: formId })
  return form
})
