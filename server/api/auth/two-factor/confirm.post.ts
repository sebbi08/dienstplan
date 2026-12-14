import { twoFactorCodeSchema } from '../../../schemas'
import { confirmTwoFactorSetup } from '../../../services/twoFactor'
import { logAccess, userSubject } from '../../../services/accessLog'

/**
 * The first code from the app switches the second step on; the answer holds the Wiederherstellungs-Codes (shown once).
 * Every other session of the account ends (one signed in with the password alone must not become a full one); this one
 * goes on with the new session version.
 */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event, { allowTwoFactorSetup: true })
  const { code } = await readValidatedBody(event, twoFactorCodeSchema.parse)
  const db = useDb()
  const { codes, sessionVersion } = confirmTwoFactorSetup(db, user, code, new Date(), await ownSessionId(event))
  logAccess(db, user, { action: 'access.twoFactorSetUp', subject: userSubject(db, user.id) })
  await keepOwnSession(event, sessionVersion)
  return { codes }
})
