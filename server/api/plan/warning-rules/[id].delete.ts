import { idParams } from '../../../schemas'
import { deleteWarningRule } from '../../../services/warningRules'

/** Deletes a rule „Immer ausblenden…“ of the active facility (Einstellungen → Dienstplan); its warnings show again. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'plan.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  deleteWarningRule(useDb(), admin.facilityId, id)
  return { ok: true }
})
