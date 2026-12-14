import { idParams, pinSchema } from '../../../schemas'
import { preparePinHash, setPin } from '../../../services/terminal'
import { assertPinManageable } from '../../../services/users'
import { employeeSubject, logAccess } from '../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { pin } = await readValidatedBody(event, pinSchema.parse)
  assertPinManageable(useDb(), admin, admin.facilityId, id)
  await preparePinHash(pin)
  setPin(useDb(), admin.facilityId, id, pin)
  logAccess(useDb(), admin, { action: 'access.pin', subject: employeeSubject(useDb(), id), detail: 'PIN gesetzt' })
  return { ok: true }
})
