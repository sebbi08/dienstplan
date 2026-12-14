import { groupReadAccessSchema, idParams } from '../../../schemas'
import { readAccessFacility, setReadAccess } from '../../../services/groupReadAccess'
import { logAccess, NO_SUBJECT } from '../../../services/accessLog'

/**
 * Sets the groups the staff of this group may also read (one direction; every group of the same facility). The Leitung
 * sets it for a group of the active facility, the Träger for any group (see `readAccessFacility`).
 */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'settings.facility')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { readable } = await readValidatedBody(event, groupReadAccessSchema.parse)
  const db = useDb()
  const facilityId = readAccessFacility(db, admin, id)
  setReadAccess(db, facilityId, id, readable)
  // In the group's facility (the Träger may set it for another one than the active).
  logAccess(db, admin, { action: 'access.rights', subject: { ...NO_SUBJECT, facilityId }, detail: 'Lesezugriff zwischen Gruppen', objectId: id })
  return { ok: true }
})
