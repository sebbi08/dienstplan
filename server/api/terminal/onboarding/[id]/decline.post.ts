import { idParams } from '../../../../schemas'
import { declineOnboardingStep } from '../../../../services/onboarding'
import { tabletSigner } from '../../../../services/signUnlock'

/** „Habe ich nicht erklärt“ at the tablet unlocked for signing: the new person names somebody else. */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const signer = tabletSigner(useDb(), terminal, await signUnlockToken(event))
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  declineOnboardingStep(useDb(), signer, id)
  return { ok: true }
})
