import { careFeeVersionCreateSchema } from '../../schemas'
import { createCareFeeVersion } from '../../services/careFees'

/** A new price of a care type from a day on. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'settings.facility')
  const { careTypeId, ...input } = await readValidatedBody(event, careFeeVersionCreateSchema.parse)
  return createCareFeeVersion(useDb(), admin.facilityId, careTypeId, input)
})
