import { accidentCreateSchema, idParams } from '../../../schemas'
import { createEmployeeAccident } from '../../../services/accidents'
import { employeeSubject, logAccess } from '../../../services/accessLog'

/** „Unfallanzeige ausfüllen“ in the Personalakte (Leitung/Träger); prefilled with what the actor may read. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'accidents.manage')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, accidentCreateSchema.parse)
  const db = useDb()
  const created = createEmployeeAccident(db, { user: actor, facilityId: actor.facilityId }, id, body)
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Unfallanzeige angelegt', objectId: created })
  return { id: created }
})
