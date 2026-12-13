import { formAnswersSchema, formIdParams } from '../../../schemas'
import { saveTalkFormAnswers } from '../../../services/staffTalks'
import { formSubject, logAccess } from '../../../services/accessLog'

/** Saves the answers of a talk's form (Leitung and Träger, in any state); answers with the new last change. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'talks.manage')
  // Never the manager's own talks: those are held by the Träger or another Leitung.
  const scope = { facilityId: admin.facilityId, ownEmployeeId: admin.employeeId }
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  const { answers, expectedUpdatedAt } = await readValidatedBody(event, formAnswersSchema.parse)
  const db = useDb()
  const result = saveTalkFormAnswers(db, admin, scope, formId, answers, expectedUpdatedAt)
  logAccess(db, admin, { action: 'employee.change', subject: formSubject(db, formId), detail: 'Mitarbeitergespräch: Bogen', objectId: formId })
  return result
})
