import { todayIso } from '../../../../../shared/domain/dates'
import { checkpointWal } from '../../../../db/client'
import { childBankSchema, idParams } from '../../../../schemas'
import { childSubject, logAccess } from '../../../../services/accessLog'
import { setBankDetails } from '../../../../services/childBank'
import type { ChildActor } from '../../../../lib/childViewer'

/** Saves the „Bankdaten“: children.bank in the office, and children.edit (checked by the service). */
export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.bank', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, childBankSchema.parse)
  const db = useDb()
  // The office only: the viewer is always an account.
  setBankDetails(db, actor as ChildActor, actor.facilityId, id, body, todayIso())
  logAccess(db, actor, { action: 'child.change', subject: childSubject(db, id), detail: 'Bankdaten', always: true })
  // Replaced or cleared values leave the WAL file at once, as with „Lohn und Steuer“.
  checkpointWal(useSqlite())
  return { ok: true }
})
