import { formIdParams } from '../../schemas'
import { getEmployeeAccident } from '../../services/accidents'
import { formSubject, logAccess } from '../../services/accessLog'

/** One accident report about an employee: Leitung/Träger of its facility or the employee (404 for anybody else). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const db = useDb()
  const form = getEmployeeAccident(db, accidentActor(event, user), formId)
  // The print page asks with print=1: a print, written every time.
  const print = getQuery(event).print === '1'
  logAccess(db, user, { action: print ? 'employee.print' : 'employee.open', subject: formSubject(db, formId), detail: 'Unfallanzeige', objectId: formId })
  return form
})
