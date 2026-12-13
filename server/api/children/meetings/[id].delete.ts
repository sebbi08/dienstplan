import { idParams } from '../../../schemas'
import { deleteMeeting } from '../../../services/parentMeetings'
import { logAccess, ownerSubject } from '../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'parentMeeting', id)
  deleteMeeting(db, actor, id)
  logAccess(db, actor, { action: 'child.change', subject: subject, detail: 'Elterngespräch gelöscht', objectId: id, always: true })
  return { ok: true }
})
