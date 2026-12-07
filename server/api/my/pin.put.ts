import { ownPinSchema } from '../../schemas'
import { changeOwnPin } from '../../services/ownPin'

/** „Meine Tablet-PIN“ → „PIN speichern“: the own account only; requireUser keeps the tablet out (403 forbidden). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readValidatedBody(event, ownPinSchema.parse)
  changeOwnPin(useDb(), user, body)
  return { ok: true }
})
