import { twoFactorCodeSchema } from '../../../schemas'
import { confirmTwoFactorSetup } from '../../../services/twoFactor'
import { logAccess, userSubject } from '../../../services/accessLog'

/** The first code from the app switches the second step on; the answer holds the Wiederherstellungs-Codes (shown once). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event, { allowTwoFactorSetup: true })
  const { code } = await readValidatedBody(event, twoFactorCodeSchema.parse)
  const db = useDb()
  const codes = confirmTwoFactorSetup(db, user, code)
  logAccess(db, user, { action: 'access.twoFactorSetUp', subject: userSubject(db, user.id) })
  return { codes }
})
