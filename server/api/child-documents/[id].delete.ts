import { todayIso } from '../../../shared/domain/dates'
import { checkpointWal } from '../../db/client'
import { idParams } from '../../schemas'
import { deleteDocument } from '../../services/childDocuments'
import { logAccess, ownerSubject } from '../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'childDocument', id)
  deleteDocument(db, actor, actor.facilityId, id, todayIso())
  logAccess(db, actor, { action: 'child.change', subject: subject, detail: 'Dokument gelöscht', objectId: id, always: true })
  checkpointWal(useSqlite())
  return { ok: true }
})
