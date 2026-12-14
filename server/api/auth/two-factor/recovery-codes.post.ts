import { twoFactorCodeSchema } from '../../../schemas'
import { renewRecoveryCodes } from '../../../services/twoFactor'
import { logAccess, userSubject } from '../../../services/accessLog'

/** „Neue Wiederherstellungs-Codes erstellen“ with a current code of the app; the old codes stop working. */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const { code } = await readValidatedBody(event, twoFactorCodeSchema.parse)
  const db = useDb()
  const codes = renewRecoveryCodes(db, user, code)
  logAccess(db, user, { action: 'access.recoveryCodes', subject: userSubject(db, user.id) })
  return { codes }
})
