import { accidentSaveSchema, formIdParams } from '../../schemas'
import { saveEmployeeAccident } from '../../services/accidents'
import { formSubject, logAccess } from '../../services/accessLog'

/** Saves header and answers: Leitung/Träger, or the employee a report they filled in about themselves. */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const body = await readValidatedBody(event, accidentSaveSchema.parse)
  const db = useDb()
  const result = saveEmployeeAccident(db, accidentActor(event, user), formId, body)
  logAccess(db, user, { action: 'employee.change', subject: formSubject(db, formId), detail: 'Unfallanzeige', objectId: formId })
  return result
})
