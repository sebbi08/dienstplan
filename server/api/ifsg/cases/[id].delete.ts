import { checkpointWal } from '../../../db/client'
import { idParams } from '../../../schemas'
import { deleteIfsgCase } from '../../../services/ifsg'
import { logAccess, ownerSubject } from '../../../services/accessLog'

/** Deletes a case entered by mistake (Leitung and Träger); health data, so the WAL is checkpointed at once. */
export default defineServiceHandler(async (event) => {
  const manager = await requireChildPermission(event, 'children.manage')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = ownerSubject(db, 'ifsgCase', id)
  deleteIfsgCase(db, manager, id)
  logAccess(db, manager, { action: 'child.ifsg', subject, objectId: id, detail: 'gelöscht', always: true })
  checkpointWal(useSqlite())
  return { ok: true }
})
