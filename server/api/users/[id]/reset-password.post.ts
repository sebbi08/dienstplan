import { idParams, passwordResetSchema } from '../../../schemas'
import { prepareNewPassword } from '../../../services/auth'
import { resetPassword } from '../../../services/users'
import { logAccess, userSubject } from '../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'users.manage')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { password } = await readValidatedBody(event, passwordResetSchema.parse)
  const db = useDb()
  await prepareNewPassword(password)
  resetPassword(db, actor, id, password)
  logAccess(db, actor, { action: 'access.passwordReset', subject: userSubject(db, id) })
  return { ok: true }
})
