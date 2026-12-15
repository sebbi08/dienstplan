import { mayChangeRestricted, restrictedTarget } from '../lib/restriction'
import { getActiveUser } from '../services/auth'
import { isRestricted } from '../services/restrictions'

/**
 * Sperrvermerk (Art. 18 DSGVO): a request that changes a child record or a personnel file with the mark
 * (/api/children/:id/…, /api/employees/:id/…, anything but GET; not the PIN, restrictedTarget) is refused with 409
 * child_restricted / employee_restricted when a signed-in user other than the Träger sends it. Without a (valid)
 * sign-in it passes on, so the route answers 401 first and nobody learns which records carry the mark. The routes check
 * the rights themselves; changes of a child record through other paths are refused in loadEditableChild
 * (server/lib/childRecord.ts).
 */
export default defineEventHandler(async (event) => {
  const target = restrictedTarget(event.method, event.path)
  if (target === null) return
  const db = useDb()
  if (!isRestricted(db, target.kind, target.id)) return
  const session = await getUserSession(event)
  const user = session.user ? getActiveUser(db, session.user.id) : null
  if (!user || mayChangeRestricted(user.permissions)) return
  const code = target.kind === 'child' ? 'child_restricted' : 'employee_restricted'
  throw createError({ statusCode: 409, statusMessage: code, data: { code } })
})
