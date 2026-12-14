import { bumpSessionVersion } from '../../services/auth'
import { logAccess, userSubject } from '../../services/accessLog'

/**
 * „Auf allen anderen Geräten abmelden“: every other session of the own account ends; this one goes on. Also while the
 * second step must be set up (a session signed in elsewhere with the password alone ends).
 */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event, { allowTwoFactorSetup: true })
  const db = useDb()
  const version = bumpSessionVersion(db, user.id, await ownSessionId(event), new Date())
  logAccess(db, user, { action: 'access.signOutOthers', subject: userSubject(db, user.id) })
  await keepOwnSession(event, version)
  return { ok: true }
})
