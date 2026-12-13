import { todayIso } from '../../../../shared/domain/dates'
import { childConsentsSchema, idParams } from '../../../schemas'
import { updateChildConsents } from '../../../services/children'
import { childSubject, logAccess } from '../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, childConsentsSchema.parse)
  const db = useDb()
  updateChildConsents(db, actor, actor.facilityId, id, body.answers, todayIso())
  logAccess(db, actor, { action: 'child.change', subject: childSubject(db, id), detail: 'Einwilligungen' })
  return { ok: true }
})
