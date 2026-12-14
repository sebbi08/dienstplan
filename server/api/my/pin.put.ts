import { ownPinSchema } from '../../schemas'
import { prepareOwnPassword } from '../../services/auth'
import { changeOwnPin } from '../../services/ownPin'
import { preparePinHash } from '../../services/terminal'
import { employeeSubject, logAccess } from '../../services/accessLog'

/** „Meine Tablet-PIN“ → „PIN speichern“: the own account only; requireUser keeps the tablet out (403 forbidden). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readValidatedBody(event, ownPinSchema.parse)
  const db = useDb()
  await prepareOwnPassword(db, user.id, body.currentPassword)
  await preparePinHash(body.pin)
  changeOwnPin(db, user, body)
  logAccess(db, user, { action: 'access.pin', subject: user.employeeId === null ? undefined : employeeSubject(db, user.employeeId), detail: 'eigene PIN gesetzt' })
  return { ok: true }
})
