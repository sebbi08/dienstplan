import { todayIso } from '../../../../../shared/domain/dates'
import { contactOrderSchema, idParams } from '../../../../schemas'
import { reorderContacts } from '../../../../services/childContacts'
import { childSubject, logAccess } from '../../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, contactOrderSchema.parse)
  const db = useDb()
  reorderContacts(db, actor, actor.facilityId, id, body.ids, todayIso())
  logAccess(db, actor, { action: 'child.change', subject: childSubject(db, id), detail: 'Bezugspersonen' })
  return { ok: true }
})
