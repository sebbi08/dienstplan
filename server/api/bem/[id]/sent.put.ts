import { todayIso } from '../../../../shared/domain/dates'
import { bemSentSchema, idParams } from '../../../schemas'
import { setBemSent } from '../../../services/bem'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** „Verschickt am“ of the BEM invitation (changed, never cleared), only while no answer is entered. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { invitedOn } = await readValidatedBody(event, bemSentSchema.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'bemProcess', id)
  setBemSent(db, scope, id, invitedOn, todayIso())
  logAccess(db, admin, { action: 'employee.change', subject: subject, detail: 'Abwesenheit/Gesundheit', objectId: id })
  return { ok: true }
})
