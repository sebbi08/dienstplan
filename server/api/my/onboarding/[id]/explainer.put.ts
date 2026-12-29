import { idParams, onboardingExplainerSchema } from '../../../../schemas'
import { chooseOnboardingExplainer } from '../../../../services/onboarding'
import { accountSigner } from '../../../../services/signRequests'

/** The new person names who explained a step of the own checklist. */
export default defineServiceHandler(async (event) => {
  const signer = accountSigner(await requireUser(event))
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { explainerId } = await readValidatedBody(event, onboardingExplainerSchema.parse)
  chooseOnboardingExplainer(useDb(), signer, id, explainerId)
  return { ok: true }
})
