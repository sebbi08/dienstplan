import { bumpSessionVersion } from '../../services/auth'
import { logAccess, userSubject } from '../../services/accessLog'

/** „Auf allen anderen Geräten abmelden“: every other session of the own account ends; this one goes on. */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const db = useDb()
  const version = bumpSessionVersion(db, user.id)
  logAccess(db, user, { action: 'access.signOutOthers', subject: userSubject(db, user.id) })
  await keepOwnSession(event, version)
  return { ok: true }
})
