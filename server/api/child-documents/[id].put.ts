import { todayIso } from '../../../shared/domain/dates'
import { childDocumentSchema, idParams } from '../../schemas'
import { updateDocument } from '../../services/childDocuments'
import { logAccess, ownerSubject } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, childDocumentSchema.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'childDocument', id)
  updateDocument(db, actor, actor.facilityId, id, body, todayIso())
  logAccess(db, actor, { action: 'child.change', subject: subject, detail: 'Dokument geändert', objectId: id })
  return { ok: true }
})
