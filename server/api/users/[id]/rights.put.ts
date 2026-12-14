import { idParams, userRightsSchema } from '../../../schemas'
import { saveUserRights } from '../../../services/rights'
import { logAccess, userSubject } from '../../../services/accessLog'

/**
 * Replaces a person's exceptions. The Träger any of them; the Leitung only „eintragen und Akten ändern“ and „Vertrauliches öffnen“ of a
 * Mitarbeiter of its facility (the service answers 403 for anything else).
 */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'users.manage')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { overrides } = await readValidatedBody(event, userRightsSchema.parse)
  const db = useDb()
  const result = saveUserRights(db, actor, id, overrides)
  logAccess(db, actor, { action: 'access.rights', subject: userSubject(db, id), detail: 'Ausnahmen der Person' })
  return result
})
