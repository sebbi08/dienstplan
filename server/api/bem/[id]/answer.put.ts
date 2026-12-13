import { todayIso } from '../../../../shared/domain/dates'
import { bemAnswerSchema, idParams } from '../../../schemas'
import { answerBem } from '../../../services/bem'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** The employee's answer (angenommen / abgelehnt / keine Antwort), dated; declined and no answer end the BEM. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { answer, date } = await readValidatedBody(event, bemAnswerSchema.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'bemProcess', id)
  answerBem(db, scope, id, answer, date, todayIso())
  logAccess(db, admin, { action: 'employee.change', subject: subject, detail: 'Abwesenheit/Gesundheit', objectId: id })
  return { ok: true }
})
