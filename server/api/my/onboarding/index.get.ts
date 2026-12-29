import { myOnboarding } from '../../../services/onboarding'
import { accountSigner } from '../../../services/signRequests'

/** The own Einarbeitungs-Checkliste and the steps others named this person at (403 no_employee without a linked employee). */
export default defineServiceHandler(async (event) => {
  const signer = accountSigner(await requireUser(event))
  return myOnboarding(useDb(), signer)
})
