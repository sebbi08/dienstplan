import { ROLE_LOG_LABELS } from '../../../../shared/domain/accessLog'
import { rightsRoleParams, roleRightsSchema } from '../../../schemas'
import { rightsRole, saveRoleRights } from '../../../services/rights'
import { logAccess } from '../../../services/accessLog'

/** Sets the switches of Leitung or Mitarbeiter (Träger only); applies to every account of the role from its next request. */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'rights.manage', { facility: 'none' })
  const { role } = await getValidatedRouterParams(event, rightsRoleParams.parse)
  const { bundles } = await readValidatedBody(event, roleRightsSchema.parse)
  const db = useDb()
  const result = saveRoleRights(db, rightsRole(role), bundles)
  logAccess(db, user, { action: 'access.rights', subject: undefined, detail: `Rolle ${ROLE_LOG_LABELS[rightsRole(role)]}` })
  return result
})
