import { accidentCreateSchema, idParams } from '../../../../schemas'
import { createChildAccident } from '../../../../services/accidents'
import { childSubject, logAccess } from '../../../../services/accessLog'

/** „Unfallbericht ausfüllen“: whoever keeps the child's attendance (the group scope is checked by the service). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.attendance')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, accidentCreateSchema.parse)
  const db = useDb()
  const created = createChildAccident(db, viewer, id, body)
  logAccess(db, viewer, { action: 'child.change', subject: childSubject(db, id), detail: 'Unfallbericht angelegt', objectId: created })
  return { id: created }
})
