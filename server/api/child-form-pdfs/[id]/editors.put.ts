import { childFormEditorsSchema, idParams } from '../../../schemas'
import { setChildFormPdfEditors } from '../../../services/childFormPdfs'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** „Mitarbeiter freischalten“: sets the employees unlocked for the PDF observation (Leitung and Träger; checked by the service). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { employeeIds } = await readValidatedBody(event, childFormEditorsSchema.parse)
  const db = useDb()
  const editors = setChildFormPdfEditors(db, viewer, id, employeeIds)
  logAccess(db, viewer, { action: 'child.change', subject: ownerSubject(db, 'childFormPdf', id), detail: 'PDF-Bogen: Freischaltung', objectId: id })
  return editors
})
