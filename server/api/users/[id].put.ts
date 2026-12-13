import { eq } from 'drizzle-orm'
import { users } from '../../db/schema'
import { idParams, userUpdateSchema } from '../../schemas'
import { updateUser } from '../../services/users'
import { logAccess, userChangeDetail, userSubject } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'users.manage')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const before = db.select().from(users).where(eq(users.id, id)).get()
  const result = updateUser(db, actor, id, await readValidatedBody(event, userUpdateSchema.parse))
  logAccess(db, actor, { action: 'access.userChanged', subject: userSubject(db, id), detail: userChangeDetail(db, before, id) })
  return result
})
