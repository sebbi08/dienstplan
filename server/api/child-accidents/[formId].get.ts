import { formIdParams } from '../../schemas'
import { getChildAccident } from '../../services/accidents'
import { formSubject, logAccess } from '../../services/accessLog'

/** One accident report about a child with content, answers, attachments and the viewer's right. */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const db = useDb()
  const accident = getChildAccident(db, viewer, formId)
  // The print page asks with print=1: a print, written every time.
  const print = getQuery(event).print === '1'
  logAccess(db, viewer, { action: print ? 'child.print' : 'child.accident', subject: formSubject(db, formId), objectId: formId, detail: print ? 'Unfallbericht' : '' })
  return accident
})
