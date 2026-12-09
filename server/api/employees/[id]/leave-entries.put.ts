import { idParams, leaveEntryReplaceSchema } from '../../../schemas'
import { replaceLeave } from '../../../services/leaveEntries'

/**
 * „Bearbeiten“ of a listed period (Urlaub, Sonderurlaub, ÜF, Fortbildung, Schule): the old period is replaced by the new
 * one in one transaction. As entering and removing (plan.edit); the service checks the facility and the own employee.
 */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'plan.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return replaceLeave(useDb(), admin, admin.facilityId, id, await readValidatedBody(event, leaveEntryReplaceSchema.parse))
})
