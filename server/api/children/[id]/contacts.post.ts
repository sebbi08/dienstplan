import { todayIso } from '../../../../shared/domain/dates'
import { childContactSchema, idParams } from '../../../schemas'
import { addContact } from '../../../services/childContacts'
import { childSubject, logAccess } from '../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, childContactSchema.parse)
  const db = useDb()
  const created = addContact(db, actor, actor.facilityId, id, body, todayIso())
  logAccess(db, actor, { action: 'child.change', subject: childSubject(db, id), detail: 'Bezugspersonen', objectId: created })
  return { id: created }
})
