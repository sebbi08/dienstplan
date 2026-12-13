import { ROLE_LOG_LABELS } from '../../../../../shared/domain/accessLog'
import { rightsRoleParams } from '../../../../schemas'
import { resetRoleRights, rightsRole } from '../../../../services/rights'
import { logAccess } from '../../../../services/accessLog'

/** Puts the role back to the Grundeinstellung (Träger only). */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'rights.manage', { facility: 'none' })
  const { role } = await getValidatedRouterParams(event, rightsRoleParams.parse)
  const db = useDb()
  const result = resetRoleRights(db, rightsRole(role))
  logAccess(db, user, { action: 'access.rights', subject: undefined, detail: `Rolle ${ROLE_LOG_LABELS[rightsRole(role)]}: Grundeinstellung` })
  return result
})
