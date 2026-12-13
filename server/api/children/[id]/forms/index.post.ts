import { childFormCreateSchema, idParams } from '../../../../schemas'
import { createChildForm } from '../../../../services/childForms'
import { childSubject, logAccess } from '../../../../services/accessLog'

/**
 * Starts an observation form for the child; the service lets managers, with „Bögen der eigenen Gruppe“ the staff whose
 * home group is the child's group, and the key educator at the tablet.
 */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, childFormCreateSchema.parse)
  const db = useDb()
  const created = createChildForm(db, viewer, id, body)
  logAccess(db, viewer, { action: 'child.change', subject: childSubject(db, id), detail: 'Bogen angelegt', objectId: created })
  return { id: created }
})
