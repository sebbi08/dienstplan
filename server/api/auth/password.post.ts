import { passwordChangeSchema } from '../../schemas'
import { changePassword, sessionPayload } from '../../services/auth'
import { logAccess, userSubject } from '../../services/accessLog'

/**
 * „Passwort ändern“ (also the forced change, before the second step is set up): every other session of the account ends,
 * this one goes on with the new session version.
 */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event, { allowPasswordChange: true, allowTwoFactorSetup: true })
  const body = await readValidatedBody(event, passwordChangeSchema.parse)
  const db = useDb()
  const version = changePassword(db, user.id, body.currentPassword, body.newPassword)
  logAccess(db, user, { action: 'access.passwordChanged', subject: userSubject(db, user.id) })
  const updated = { ...sessionPayload(user), mustChangePassword: false }
  await keepOwnSession(event, version, updated)
  return updated
})
