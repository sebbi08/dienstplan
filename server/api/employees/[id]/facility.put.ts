import type { EmployeeMoveResultDto } from '../../../../shared/types/api'
import { employeeFacilitySchema, idParams } from '../../../schemas'
import { moveEmployeeToFacility } from '../../../services/employees'
import { employeeSubject, facilityName, logAccess } from '../../../services/accessLog'

export default defineServiceHandler(async (event): Promise<EmployeeMoveResultDto> => {
  const provider = await requirePermission(event, 'employees.moveFacility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { facilityId } = await readValidatedBody(event, employeeFacilitySchema.parse)
  // `inspectionsRemoved`: inspection records the new facility cannot show (the page says so).
  const db = useDb()
  const subject = employeeSubject(db, id)
  const result = moveEmployeeToFacility(db, provider, id, facilityId)
  logAccess(db, provider, { action: 'employee.change', subject: subject, detail: `in andere Einrichtung: ${facilityName(db, facilityId)}`, always: true })
  return result
})
