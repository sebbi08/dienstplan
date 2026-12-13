import { todayIso } from '../../../../../shared/domain/dates'
import { requiredDocumentParams, requiredInspectionSchema } from '../../../../schemas'
import { recordInspection } from '../../../../services/requiredDocuments'
import { employeeSubject, logAccess } from '../../../../services/accessLog'

/** „Einsicht vermerken“ of a Pflichtdokument „nur Einsicht vermerken“ (§ 72a Abs. 5 SGB VIII): the day and the box, no file. */
export default defineServiceHandler(async (event) => {
  const actor = await requirePermission(event, 'employees.view')
  const { id, typeId } = await getValidatedRouterParams(event, requiredDocumentParams.parse)
  const db = useDb()
  recordInspection(db, actor, actor.facilityId, id, typeId, await readValidatedBody(event, requiredInspectionSchema.parse), todayIso())
  logAccess(db, actor, { action: 'employee.change', subject: employeeSubject(db, id), detail: 'Einsicht in Pflichtdokument', objectId: typeId })
  return { ok: true }
})
