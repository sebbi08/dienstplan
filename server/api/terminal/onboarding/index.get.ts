import { myOnboarding } from '../../../services/onboarding'
import { tabletSigner } from '../../../services/signUnlock'

/** At the tablet unlocked for signing: that person's own checklist and the steps they are named at (403 sign_locked otherwise). */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const signer = tabletSigner(useDb(), terminal, await signUnlockToken(event))
  return myOnboarding(useDb(), signer)
})
