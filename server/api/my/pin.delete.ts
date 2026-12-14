import { ownPinResetSchema } from '../../schemas'
import { prepareOwnPassword } from '../../services/auth'
import { resetOwnPin } from '../../services/ownPin'
import { employeeSubject, logAccess } from '../../services/accessLog'

/** „PIN zurücksetzen“: the own account only, after the own password; requireUser keeps the tablet out (403 forbidden). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readValidatedBody(event, ownPinResetSchema.parse)
  const db = useDb()
  await prepareOwnPassword(db, user.id, body.currentPassword)
  resetOwnPin(db, user, body)
  logAccess(db, user, { action: 'access.pin', subject: user.employeeId === null ? undefined : employeeSubject(db, user.employeeId), detail: 'eigene PIN gelöscht' })
  return { ok: true }
})
