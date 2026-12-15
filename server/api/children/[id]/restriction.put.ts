import { todayIso } from '../../../../shared/domain/dates'
import { idParams, restrictionSchema } from '../../../schemas'
import { childSubject, logAccess } from '../../../services/accessLog'
import { setChildRestriction } from '../../../services/restrictions'

/**
 * Sperrvermerk „Verarbeitung eingeschränkt“ (Art. 18 DSGVO): the Träger sets, changes or lifts it with a reason. While
 * it is set, only the Träger changes the record; staff and the tablet do not see it. Written to the access log.
 */
export default defineServiceHandler(async (event) => {
  const provider = await requirePermission(event, 'retention.delete')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, restrictionSchema.parse)
  const db = useDb()
  const result = setChildRestriction(db, provider, provider.facilityId, id, input, todayIso())
  if (result.change !== null) {
    logAccess(db, provider, { action: 'child.restrict', subject: childSubject(db, id), detail: result.change, always: true })
  }
  return { restriction: result.restriction }
})
