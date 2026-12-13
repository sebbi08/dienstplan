import { idParams, talkFormAddSchema } from '../../../schemas'
import { addTalkForm } from '../../../services/staffTalks'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** Adds a form from an active staff template to a talk. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'talks.manage')
  // Never the manager's own talks: those are held by the Träger or another Leitung.
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { templateId } = await readValidatedBody(event, talkFormAddSchema.parse)
  const db = useDb()
  const created = addTalkForm(db, admin, scope, id, templateId)
  logAccess(db, admin, { action: 'employee.change', subject: ownerSubject(db, 'staffTalk', id), detail: 'Mitarbeitergespräch: Bogen angelegt', objectId: created })
  return { id: created }
})
