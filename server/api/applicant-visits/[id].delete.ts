import { checkpointWal } from '../../db/client'
import { idParams } from '../../schemas'
import { deleteApplicant } from '../../services/visits'
import { applicantSubject, logAccess } from '../../services/accessLog'

/** Deletes an applicant with days, documents and forms; the bytes leave the WAL at once. */
export default defineServiceHandler(async (event): Promise<{ ok: true }> => {
  const actor = await requirePermission(event, 'visits.manage')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const subject = applicantSubject(db, id)
  deleteApplicant(db, actor, id)
  logAccess(db, actor, { action: 'applicant.delete', subject: subject })
  checkpointWal(useSqlite())
  return { ok: true }
})
