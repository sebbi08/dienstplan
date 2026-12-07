import { ownPinResetSchema } from '../../schemas'
import { resetOwnPin } from '../../services/ownPin'

/** „PIN zurücksetzen“: the own account only, after the own password; requireUser keeps the tablet out (403 forbidden). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readValidatedBody(event, ownPinResetSchema.parse)
  resetOwnPin(useDb(), user, body)
  return { ok: true }
})
