import { idParams, parentMeetingSchema } from '../../../schemas'
import { updateMeeting } from '../../../services/parentMeetings'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** Changes a parent meeting; without a note the stored one stays (staff never send one). */
export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, parentMeetingSchema.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'parentMeeting', id)
  updateMeeting(db, actor, id, body)
  logAccess(db, actor, { action: 'child.change', subject: subject, detail: 'Elterngespräche', objectId: id })
  return { ok: true }
})
