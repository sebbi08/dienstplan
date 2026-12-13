import { formRevisionParams } from '../../../../schemas'
import { getChildFormRevision } from '../../../../services/childFormHistory'
import { formSubject, logAccess } from '../../../../services/accessLog'

/** One stored state of an observation form („Stand vom …“); whoever may open the form reads it (checked by the service). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { formId, revisionId } = await getValidatedRouterParams(event, formRevisionParams.parse)
  const db = useDb()
  const revision = getChildFormRevision(db, viewer, formId, revisionId)
  logAccess(db, viewer, { action: 'child.form', subject: formSubject(db, formId), objectId: formId, detail: 'frühere Fassung' })
  return revision
})
