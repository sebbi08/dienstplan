import { todayIso } from '../../../shared/domain/dates'
import { childContactSchema, idParams } from '../../schemas'
import { updateContact } from '../../services/childContacts'
import { logAccess, ownerSubject } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, childContactSchema.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'childContact', id)
  updateContact(db, actor, actor.facilityId, id, body, todayIso())
  logAccess(db, actor, { action: 'child.change', subject: subject, detail: 'Bezugspersonen', objectId: id })
  return { ok: true }
})
