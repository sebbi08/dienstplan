import { countsOnlySchema, idParams } from '../../../schemas'
import { setCountsOnly } from '../../../services/countsOnly'
import { employeeSubject, logAccess } from '../../../services/accessLog'

/** Switches „Nur Kinderzahlen“ of the employee (Leitung for Mitarbeiter of her facility, Träger; checked in the service). */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'users.manage')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { countsOnly } = await readValidatedBody(event, countsOnlySchema.parse)
  const db = useDb()
  const result = setCountsOnly(db, actor, id, countsOnly)
  logAccess(db, actor, { action: 'access.rights', subject: employeeSubject(db, id), detail: countsOnly ? 'Nur Kinderzahlen an' : 'Nur Kinderzahlen aus' })
  return result
})
