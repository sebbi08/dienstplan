import { checkpointWal } from '../../db/client'
import { idParams } from '../../schemas'
import { deleteCareFeeLetter } from '../../services/careFees'
import { childSubject, logAccess } from '../../services/accessLog'

/** „Löschen“ of a printed „Betreuungskosten-Bescheinigung“ with its PDF copy (Leitung and Träger, office only). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.manage', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const { childId, year } = deleteCareFeeLetter(db, viewer, id)
  logAccess(db, viewer, { action: 'child.change', subject: childSubject(db, childId), objectId: id, detail: `Betreuungskosten-Bescheinigung ${year} gelöscht`, always: true })
  // The PDF copy is gone from the database file too (as with any deleted document).
  checkpointWal(useSqlite())
  return { ok: true }
})
