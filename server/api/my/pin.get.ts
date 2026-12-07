import { ownPinStatus } from '../../services/ownPin'

/** „Meine Tablet-PIN“: whether the own PIN is set, nothing else; requireUser keeps the tablet out (403 forbidden). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  return ownPinStatus(useDb(), user)
})
