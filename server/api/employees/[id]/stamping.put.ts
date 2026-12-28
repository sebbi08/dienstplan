import { idParams, stampingSchema } from '../../../schemas'
import { employeeSubject, logAccess } from '../../../services/accessLog'
import { setStampingOptions } from '../../../services/employees'

/** Stempeln, Pausen and „Flexible Arbeitszeit“ of the employee; a change of the latter is logged (it changes the hours account). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, stampingSchema.parse)
  const db = useDb()
  const { flexibleChanged } = setStampingOptions(db, admin.facilityId, id, body, admin.permissions, admin.employeeId)
  if (flexibleChanged) {
    logAccess(db, admin, {
      action: 'employee.change', subject: employeeSubject(db, id),
      detail: body.flexibleHours ? 'Flexible Arbeitszeit an' : 'Flexible Arbeitszeit aus', always: true,
    })
  }
  return { ok: true }
})
