import { idParams } from '../../../../schemas'
import { ifsgDeclaration } from '../../../../services/ifsg'
import { logAccess, ownerSubject } from '../../../../services/accessLog'

/** The parents' declaration of a case to print; the service lets the child's own group and the managers. */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.attendance')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const declaration = ifsgDeclaration(db, viewer, id)
  logAccess(db, viewer, { action: 'child.ifsg', subject: ownerSubject(db, 'ifsgCase', id), objectId: id, detail: 'Erklärung ausgedruckt' })
  return declaration
})
