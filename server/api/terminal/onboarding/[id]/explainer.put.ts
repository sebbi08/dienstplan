import { idParams, onboardingExplainerSchema } from '../../../../schemas'
import { chooseOnboardingExplainer } from '../../../../services/onboarding'
import { tabletSigner } from '../../../../services/signUnlock'

/** The new person names who explained a step of the own checklist (at the tablet unlocked for signing). */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const signer = tabletSigner(useDb(), terminal, await signUnlockToken(event))
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { explainerId } = await readValidatedBody(event, onboardingExplainerSchema.parse)
  chooseOnboardingExplainer(useDb(), signer, id, explainerId)
  return { ok: true }
})
