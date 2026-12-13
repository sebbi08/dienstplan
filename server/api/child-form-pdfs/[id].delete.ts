import { checkpointWal } from '../../db/client'
import { idParams } from '../../schemas'
import { deleteChildFormPdf } from '../../services/childFormPdfs'
import { logAccess, ownerSubject } from '../../services/accessLog'

/** Deletes a PDF observation (Leitung and Träger; checked by the service). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'childFormPdf', id)
  deleteChildFormPdf(db, viewer, id)
  logAccess(db, viewer, { action: 'child.change', subject: subject, detail: 'PDF-Bogen gelöscht', objectId: id, always: true })
  checkpointWal(useSqlite())
  return { ok: true }
})
