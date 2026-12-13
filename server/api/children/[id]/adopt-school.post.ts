import { todayIso } from '../../../../shared/domain/dates'
import { adoptDistrictSchoolSchema, idParams } from '../../../schemas'
import { adoptDistrictSchool } from '../../../services/children'
import { childSubject, logAccess } from '../../../services/accessLog'

/** „Übernehmen“: the school of the child's school district becomes its „künftige Schule“ (only while it has none). */
export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { contactId } = await readValidatedBody(event, adoptDistrictSchoolSchema.parse)
  const db = useDb()
  adoptDistrictSchool(db, actor, actor.facilityId, id, contactId, todayIso())
  logAccess(db, actor, { action: 'child.change', subject: childSubject(db, id), detail: 'Schule' })
  return { ok: true }
})
