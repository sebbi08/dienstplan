import { idParams, ifsgCaseUpdateSchema } from '../../../schemas'
import { updateIfsgCase } from '../../../services/ifsg'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** Changes a case: dates and rule by the child's group and the managers, the health office fields by the managers only. */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.attendance')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  updateIfsgCase(db, viewer, id, await readValidatedBody(event, ifsgCaseUpdateSchema.parse))
  logAccess(db, viewer, { action: 'child.ifsg', subject: ownerSubject(db, 'ifsgCase', id), objectId: id, detail: 'geändert' })
  return { ok: true }
})
