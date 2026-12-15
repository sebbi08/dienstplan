import { todayIso } from '../../../../shared/domain/dates'
import { idParams, restrictionSchema } from '../../../schemas'
import { employeeSubject, logAccess } from '../../../services/accessLog'
import { setEmployeeRestriction } from '../../../services/restrictions'

/**
 * Sperrvermerk „Verarbeitung eingeschränkt“ (Art. 18 DSGVO) of a personnel file: the Träger sets, changes or lifts it
 * with a reason. While it is set, only the Träger changes the file (server/middleware/restrictions.ts). Written to the
 * access log.
 */
export default defineServiceHandler(async (event) => {
  const provider = await requirePermission(event, 'retention.delete')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, restrictionSchema.parse)
  const db = useDb()
  const result = setEmployeeRestriction(db, provider, provider.facilityId, id, input, todayIso())
  if (result.change !== null) {
    logAccess(db, provider, { action: 'employee.restrict', subject: employeeSubject(db, id), detail: result.change, always: true })
  }
  return { restriction: result.restriction }
})
