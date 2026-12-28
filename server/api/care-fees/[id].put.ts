import { careFeeVersionSchema, idParams } from '../../schemas'
import { updateCareFeeVersion } from '../../services/careFees'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'settings.facility')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return updateCareFeeVersion(useDb(), admin.facilityId, id, await readValidatedBody(event, careFeeVersionSchema.parse))
})
