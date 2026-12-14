import { userCreateSchema } from '../../schemas'
import { prepareNewPassword } from '../../services/auth'
import { createUser } from '../../services/users'
import { accountRoleLabel, logAccess, userSubject } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'users.manage')
  const db = useDb()
  const body = await readValidatedBody(event, userCreateSchema.parse)
  await prepareNewPassword(body.password)
  const result = createUser(db, actor, body)
  logAccess(db, actor, { action: 'access.userCreated', subject: userSubject(db, result.id), detail: accountRoleLabel(db, result.id) })
  return result
})
