import { idParams } from '../../schemas'
import { deleteCareFeeVersion } from '../../services/careFees'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'settings.facility')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  deleteCareFeeVersion(useDb(), admin.facilityId, id)
  return { ok: true }
})
