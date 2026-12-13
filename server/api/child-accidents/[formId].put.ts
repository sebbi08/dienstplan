import { accidentSaveSchema, formIdParams } from '../../schemas'
import { saveChildAccident } from '../../services/accidents'
import { formSubject, logAccess } from '../../services/accessLog'

/** Saves header and answers; the service checks the edit right (author or Leitung/Träger, in the attendance's scope). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.attendance')
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const body = await readValidatedBody(event, accidentSaveSchema.parse)
  const db = useDb()
  const saved = saveChildAccident(db, viewer, formId, body)
  logAccess(db, viewer, { action: 'child.change', subject: formSubject(db, formId), detail: 'Unfallbericht', objectId: formId })
  return saved
})
