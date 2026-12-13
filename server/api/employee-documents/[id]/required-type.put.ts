import { idParams, requiredDocumentLinkSchema } from '../../../schemas'
import { linkRequiredDocument } from '../../../services/requiredDocuments'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** „Vorhandenes Dokument zuordnen“ (or the link removed): the document becomes a Pflichtdokument of its folder. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { typeId } = await readValidatedBody(event, requiredDocumentLinkSchema.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'employeeDocument', id)
  linkRequiredDocument(db, actor, actor.facilityId, id, typeId)
  logAccess(db, actor, { action: 'employee.change', subject: subject, detail: 'Dokument zugeordnet', objectId: id })
  return { ok: true }
})
