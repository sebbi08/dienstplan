import { todayIso } from '../../../../shared/domain/dates'
import { childHealthSchema, idParams } from '../../../schemas'
import { updateChildHealth } from '../../../services/children'
import { childSubject, logAccess } from '../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, childHealthSchema.parse)
  const db = useDb()
  updateChildHealth(db, actor, actor.facilityId, id, body, todayIso())
  logAccess(db, actor, { action: 'child.change', subject: childSubject(db, id), detail: 'Gesundheit' })
  return { ok: true }
})
