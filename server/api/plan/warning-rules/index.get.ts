import { listWarningRules } from '../../../services/warningRules'

/** „Ausgeblendete Warnungen“ (Einstellungen → Dienstplan): the rules of the active facility, for whoever may edit the plan. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'plan.edit')
  return listWarningRules(useDb(), admin.facilityId)
})
