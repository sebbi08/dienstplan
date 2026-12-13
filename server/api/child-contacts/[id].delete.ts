import { todayIso } from '../../../shared/domain/dates'
import { idParams } from '../../schemas'
import { deleteContact } from '../../services/childContacts'
import { logAccess, ownerSubject } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'childContact', id)
  deleteContact(db, actor, actor.facilityId, id, todayIso())
  logAccess(db, actor, { action: 'child.change', subject: subject, detail: 'Bezugsperson gelöscht', objectId: id, always: true })
  return { ok: true }
})
