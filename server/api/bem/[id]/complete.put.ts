import { todayIso } from '../../../../shared/domain/dates'
import { bemCompleteSchema, idParams } from '../../../schemas'
import { completeBem } from '../../../services/bem'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** „Abschließen“ of an accepted BEM, dated. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.sickness')
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { date } = await readValidatedBody(event, bemCompleteSchema.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'bemProcess', id)
  completeBem(db, scope, id, date, todayIso())
  logAccess(db, admin, { action: 'employee.change', subject: subject, detail: 'Abwesenheit/Gesundheit: abgeschlossen', objectId: id })
  return { ok: true }
})
