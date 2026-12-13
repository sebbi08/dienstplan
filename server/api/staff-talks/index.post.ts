import { staffTalkSchema } from '../../schemas'
import { createTalk } from '../../services/staffTalks'
import { logAccess, ownerSubject } from '../../services/accessLog'

/** A new talk with an employee of the active facility, with one form per chosen staff template. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'talks.manage')
  // Never the manager's own talks: those are held by the Träger or another Leitung.
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const body = await readValidatedBody(event, staffTalkSchema.parse)
  const db = useDb()
  const created = createTalk(db, admin, scope, body)
  logAccess(db, admin, { action: 'employee.change', subject: ownerSubject(db, 'staffTalk', created), detail: 'Mitarbeitergespräch angelegt', objectId: created })
  return { id: created }
})
