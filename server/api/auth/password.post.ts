import { passwordChangeSchema } from '../../schemas'
import { changePassword, sessionPayload } from '../../services/auth'
import { USER_SESSION_SECONDS } from '../../lib/session'
import { logAccess, userSubject } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const user = await requireUser(event, { allowPasswordChange: true })
  const body = await readValidatedBody(event, passwordChangeSchema.parse)
  const db = useDb()
  changePassword(db, user.id, body.currentPassword, body.newPassword)
  logAccess(db, user, { action: 'access.passwordChanged', subject: userSubject(db, user.id) })
  const updated = { ...sessionPayload(user), mustChangePassword: false }
  // setUserSession merges (defu) with the stored data, so loggedInAt is kept; the tablet never gets here
  // (requireUser rejects it), so the cookie keeps the normal 30-day lifetime.
  await setUserSession(event, { user: updated }, { maxAge: USER_SESSION_SECONDS })
  return updated
})
