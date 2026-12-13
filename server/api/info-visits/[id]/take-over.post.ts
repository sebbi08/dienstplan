import { checkpointWal } from '../../../db/client'
import { idParams, infoVisitTakeOverSchema } from '../../../schemas'
import { takeOverInfoVisit } from '../../../services/visits'
import { childSubject, logAccess } from '../../../services/accessLog'

/**
 * „Als Vormerkung übernehmen“: creates the waitlist child and moves documents and forms; the service also asks for the
 * right to create children (403). The documents' old rows leave the WAL at once.
 */
export default defineServiceHandler(async (event): Promise<{ childId: number }> => {
  const actor = await requirePermission(event, 'visits.manage')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, infoVisitTakeOverSchema.parse)
  const db = useDb()
  const childId = takeOverInfoVisit(db, actor, id, body)
  logAccess(db, actor, { action: 'child.create', subject: childSubject(db, childId), detail: 'aus Infogespräch übernommen' })
  checkpointWal(useSqlite())
  return { childId }
})
