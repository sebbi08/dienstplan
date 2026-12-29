import { todayIso } from '../../../../shared/domain/dates'
import { childFamilySchema, idParams } from '../../../schemas'
import { childSubject, logAccess } from '../../../services/accessLog'
import { updateChildFamily } from '../../../services/childFamily'

/** Saves the section „Familie“: Leitung and Träger in the office (the service refuses the tablet). */
export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.manage', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, childFamilySchema.parse)
  const db = useDb()
  updateChildFamily(db, actor, actor.facilityId, id, body, todayIso())
  logAccess(db, actor, { action: 'child.change', subject: childSubject(db, id), detail: 'Familie' })
  return { ok: true }
})
