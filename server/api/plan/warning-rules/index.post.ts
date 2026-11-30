import { warningRuleSchema } from '../../../schemas'
import { createWarningRule } from '../../../services/warningRules'

/**
 * „Immer ausblenden…“: whoever may edit the plan (also in the plan editor at the tablet) hides a recurring warning of the
 * active facility; the service checks the scope and refuses the legal hints.
 */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'plan.edit', { tabletPlanEdit: true })
  const input = await readValidatedBody(event, warningRuleSchema.parse)
  return createWarningRule(useDb(), admin.facilityId, admin, input)
})
