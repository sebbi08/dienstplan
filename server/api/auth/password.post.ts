import { passwordChangeSchema } from '../../schemas'
import { changePassword, prepareNewPassword, prepareOwnPassword, sessionPayload } from '../../services/auth'
import { logAccess, userSubject } from '../../services/accessLog'

/**
 * „Passwort ändern“ (also the forced change, before the second step is set up): every other session of the account ends,
 * this one goes on with the new session version.
 */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event, { allowPasswordChange: true, allowTwoFactorSetup: true })
  const body = await readValidatedBody(event, passwordChangeSchema.parse)
  const db = useDb()
  await prepareOwnPassword(db, user.id, body.currentPassword)
  await prepareNewPassword(body.newPassword)
  const version = changePassword(db, user.id, body.currentPassword, body.newPassword, new Date(), await ownSessionId(event))
  logAccess(db, user, { action: 'access.passwordChanged', subject: userSubject(db, user.id) })
  const updated = { ...sessionPayload(user), mustChangePassword: false }
  await keepOwnSession(event, version, updated)
  return updated
})
