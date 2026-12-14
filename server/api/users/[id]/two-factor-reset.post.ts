import { idParams } from '../../../schemas'
import { resetTwoFactor } from '../../../services/users'
import { logAccess, userSubject } from '../../../services/accessLog'

/**
 * „Zweiten Anmeldeschritt zurücksetzen“ (lost phone): the Träger only – the Leitung not, although it manages Leitung
 * accounts (see resetTwoFactor). The account sets the step up again at its next sign-in.
 */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'users.providerAccounts')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  resetTwoFactor(db, actor, id)
  logAccess(db, actor, { action: 'access.twoFactorReset', subject: userSubject(db, id) })
  return { ok: true }
})
